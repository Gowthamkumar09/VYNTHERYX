import crypto from 'node:crypto';

/**
 * Operator session + rate limiting.
 *
 * The session cookie is NOT the raw operator token (the old design: a
 * leaked cookie = the permanent token). It is a signed, expiring
 * server-side session id: `v1.<sid>.<expMs>.<hmac>`, HMAC keyed by a
 * hash of the operator token so rotating the token invalidates every
 * session. Sessions live in memory: logout revokes that sid, a fresh
 * login rotates (revokes all previous sids — single-operator system),
 * and a host restart requires one re-login. That is deliberate:
 * revocation that survives restart would need durable storage, and a
 * stolen cookie dying on restart is the safer failure mode.
 */
export const OPERATOR_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h

function signingKey(apiToken: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`vyntheryx-operator-session:${apiToken}`)
    .digest();
}

function sign(apiToken: string, sid: string, expMs: number): string {
  return crypto
    .createHmac('sha256', signingKey(apiToken))
    .update(`v1.${sid}.${expMs}`)
    .digest('base64url');
}

export class OperatorSessionStore {
  private readonly sessions = new Map<string, number>(); // sid -> expMs

  constructor(private readonly ttlMs: number = OPERATOR_SESSION_TTL_MS) {}

  /** Create a session, revoking every previous one (rotation). */
  create(apiToken: string, nowMs: number = Date.now()): string {
    this.sessions.clear();
    const sid = crypto.randomBytes(32).toString('base64url');
    const expMs = nowMs + this.ttlMs;
    this.sessions.set(sid, expMs);
    return `v1.${sid}.${expMs}.${sign(apiToken, sid, expMs)}`;
  }

  /** True only for a well-signed, unexpired, non-revoked session. */
  verify(cookieValue: string, apiToken: string, nowMs: number = Date.now()): boolean {
    const parts = String(cookieValue || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return false;
    const [, sid, expRaw, presented] = parts;
    const expMs = Number(expRaw);
    if (!sid || !Number.isFinite(expMs) || expMs <= nowMs) return false;
    const storedExp = this.sessions.get(sid);
    if (storedExp === undefined || storedExp !== expMs) return false;
    const expected = Buffer.from(sign(apiToken, sid, expMs));
    const actual = Buffer.from(presented);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }

  /** Revoke the session named by a cookie value (logout). */
  revoke(cookieValue: string): void {
    const sid = String(cookieValue || '').split('.')[1];
    if (sid) this.sessions.delete(sid);
  }

  revokeAll(): void {
    this.sessions.clear();
  }

  get size(): number {
    return this.sessions.size;
  }
}

/**
 * Fixed-window per-key rate limiter (in memory; single-instance host).
 * `hit` returns retry-after seconds when the limit is exceeded.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetMs: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Record an attempt; returns 0 if allowed, else Retry-After seconds. */
  hit(key: string, nowMs: number = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetMs <= nowMs) {
      this.buckets.set(key, { count: 1, resetMs: nowMs + this.windowMs });
      this.prune(nowMs);
      return 0;
    }
    bucket.count += 1;
    if (bucket.count > this.limit) {
      return Math.max(1, Math.ceil((bucket.resetMs - nowMs) / 1000));
    }
    return 0;
  }

  /** Peek without recording: retry-after seconds if already over. */
  retryAfter(key: string, nowMs: number = Date.now()): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetMs <= nowMs || bucket.count < this.limit) return 0;
    return Math.max(1, Math.ceil((bucket.resetMs - nowMs) / 1000));
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private prune(nowMs: number): void {
    if (this.buckets.size < 10000) return;
    for (const [k, v] of this.buckets) {
      if (v.resetMs <= nowMs) this.buckets.delete(k);
    }
  }
}
