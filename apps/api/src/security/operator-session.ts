import crypto from 'node:crypto';

export const OPERATOR_COOKIE = 'vyntheryx_operator';
export const OPERATOR_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function parseCookie(header: string | undefined, name: string): string {
  for (const part of (header ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(rest.join('=') ?? '');
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function tokenMatches(presented: string, expectedToken: string): boolean {
  const expected = Buffer.from(expectedToken);
  const actual = Buffer.from(presented);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Signed expiring session; cookie never contains the raw operator
 * token. Same v1.<sid>.<expMs>.<hmac> format OperatorSessionStore
 * issues (auth-hardening.ts) so every route verifies one format.
 * Stateless verify: survives refresh/browser/host restart for 30 days.
 */
function sessionSigningKey(apiToken: string): Buffer {
  return crypto.createHash('sha256').update(`vyntheryx-operator-session:${apiToken}`).digest();
}
function sessionSign(apiToken: string, sid: string, expMs: number): string {
  return crypto.createHmac('sha256', sessionSigningKey(apiToken)).update(`v1.${sid}.${expMs}`).digest('base64url');
}
export function mintOperatorSession(apiToken: string, now = Date.now()): string {
  const sid = crypto.randomBytes(32).toString('base64url');
  const exp = now + OPERATOR_SESSION_TTL_MS;
  return `v1.${sid}.${exp}.${sessionSign(apiToken, sid, exp)}`;
}

export function operatorSessionValid(value: string, apiToken: string, now = Date.now()): boolean {
  const parts = String(value || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const [, sid, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!sid || !Number.isFinite(exp) || exp <= now || !sig) return false;
  return tokenMatches(sig, sessionSign(apiToken, sid, exp));
}

/**
 * Canonical pathname for auth decisions. Fastify routes the decoded path,
 * so checking the raw URL let /%61pi/v1/... skip the token hook while
 * still matching /api/v1/... handlers (verified live 2026-12-31).
 * Absolute-form request targets (RFC 7230 §5.3.2, e.g.
 * `GET http://host/api/v1/...`) are routed by Fastify to the path only,
 * so scheme+host must be stripped here too or the auth gate early-returns
 * and every operator route is reachable unauthenticated (2027-01-02).
 * Decode repeatedly (bounded), normalise separators, and fail closed
 * (null) on malformed percent-encoding.
 */
export function canonicalPathname(rawUrl: string): string | null {
  const raw = String(rawUrl || '');
  let pathname: string;
  if (/^[/\\]{3,}/.test(raw)) {
    // ///api/v1/... — extra leading separators, judge as origin-form path.
    pathname = raw.split('?')[0].split('#')[0];
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // Absolute-form or protocol-relative: parse like the router does.
    // Backslashes first so http:\\host\api cannot smuggle a separator.
    try {
      pathname = new URL(raw.replace(/\\/g, '/'), 'http://placeholder.invalid').pathname;
    } catch {
      return null;
    }
  } else {
    pathname = raw.split('?')[0].split('#')[0];
  }
  for (let i = 0; i < 3; i++) {
    try {
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) break;
      pathname = decoded;
    } catch {
      return null;
    }
  }
  pathname = pathname.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  // Fail closed on authority-smuggling variants (///api/..., /\host\api/...,
  // http:%2f%2fhost/api/...): if an absolute/protocol-relative target still
  // carries an /api/v1/ suffix past a bogus authority segment, auth must
  // judge that suffix, never early-return past it.
  if (
    !pathname.startsWith('/api/v1/') &&
    (/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^[/\\]{2,}/.test(raw))
  ) {
    const idx = pathname.indexOf('/api/v1/');
    if (idx > 0) pathname = pathname.slice(idx);
  }
  return pathname;
}
