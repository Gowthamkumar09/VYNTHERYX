import crypto from 'node:crypto';

/**
 * Operator session + rate limiting.
 *
 * The session cookie is NOT the raw operator token (the old design: a
 * leaked cookie = the permanent token). It is a signed, expiring
 * server-side session id: `v1.<sid>.<expMs>.<hmac>`, HMAC keyed by a
 * hash of the operator token so rotating the token invalidates every
 * session. Verification is stateless (signature + expiry only), so a
 * login survives page refresh, browser restart and host redeploy for
 * the full 30-day cookie life — the operator unlocks once per device
 * and is only asked again after logout, clearing site data, expiry,
 * or rotating the operator token. Logout revokes that sid in memory
 * for the life of the process and clears the cookie; a copied cookie
 * is killed for good by rotating the operator token.
 */
export const OPERATOR_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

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
  private readonly revoked = new Set<string>(); // sids logged out in this process

  constructor(private readonly ttlMs: number = OPERATOR_SESSION_TTL_MS) {}

  /** Create a session. Other devices' sessions stay valid. */
  create(apiToken: string, nowMs: number = Date.now()): string {
    const sid = crypto.randomBytes(32).toString('base64url');
    const expMs = nowMs + this.ttlMs;
    return `v1.${sid}.${expMs}.${sign(apiToken, sid, expMs)}`;
  }

  /** True only for a well-signed, unexpired, non-revoked session. */
  verify(cookieValue: string, apiToken: string, nowMs: number = Date.now()): boolean {
    const parts = String(cookieValue || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return false;
    const [, sid, expRaw, presented] = parts;
    const expMs = Number(expRaw);
    if (!sid || !Number.isFinite(expMs) || expMs <= nowMs) return false;
    // Stateless: no server-side sid lookup, so restarts/redeploys do
    // not log the operator out. Only an in-process logout revokes.
    if (this.revoked.has(sid)) return false;
    const expected = Buffer.from(sign(apiToken, sid, expMs));
    const actual = Buffer.from(presented);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }

  /** Revoke the session named by a cookie value (logout). */
  revoke(cookieValue: string): void {
    const sid = String(cookieValue || '').split('.')[1];
    if (sid) this.revoked.add(sid);
  }

  revokeAll(): void {
    // Stateless sessions cannot be enumerated; rotating the operator
    // token is the kill-all switch (signature key changes).
    this.revoked.clear();
  }

  get size(): number {
    return this.revoked.size;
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
