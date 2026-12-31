import crypto from 'node:crypto';

export const OPERATOR_COOKIE = 'vyntheryx_operator';
export const OPERATOR_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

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

/** Signed expiring session; cookie never contains the raw operator token. */
export function mintOperatorSession(apiToken: string, now = Date.now()): string {
  const exp = now + OPERATOR_SESSION_TTL_MS;
  const sig = crypto.createHmac('sha256', apiToken).update(`v1.${exp}`).digest('base64url');
  return `v1.${exp}.${sig}`;
}

export function operatorSessionValid(value: string, apiToken: string, now = Date.now()): boolean {
  const [v, expRaw, sig] = String(value || '').split('.');
  const exp = Number(expRaw);
  if (v !== 'v1' || !Number.isFinite(exp) || exp <= now || !sig) return false;
  const expected = crypto.createHmac('sha256', apiToken).update(`v1.${exp}`).digest('base64url');
  return tokenMatches(sig, expected);
}

/**
 * Canonical pathname for auth decisions. Fastify routes the decoded path,
 * so checking the raw URL let /%61pi/v1/... skip the token hook while
 * still matching /api/v1/... handlers (verified live 2026-12-31).
 * Decode repeatedly (bounded), normalise separators, and fail closed
 * (null) on malformed percent-encoding.
 */
export function canonicalPathname(rawUrl: string): string | null {
  let pathname = String(rawUrl || '').split('?')[0].split('#')[0];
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
  return pathname;
}
