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

export const MAX_REVOKED_SESSIONS = 10_000;
const SID_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
const SIG_RE = /^[A-Za-z0-9_-]{43}$/; // HMAC-SHA256, base64url

export class OperatorSessionStore {
  // sid -> session expiry (ms). Bounded + pruned (VY-009): a bare Set
  // fed by the public logout route grew forever on arbitrary input.
  private readonly revoked = new Map<string, number>();

  constructor(
    private readonly ttlMs: number = OPERATOR_SESSION_TTL_MS,
    private readonly maxRevoked: number = MAX_REVOKED_SESSIONS,
  ) {}

  private pruneRevoked(nowMs: number): void {
    for (const [sid, expMs] of this.revoked) {
      if (expMs <= nowMs) this.revoked.delete(sid);
    }
  }

  /** Strict shape check shared by v1/v2; returns sid+expiry or null. */
  private parseSessionShape(cookieValue: string, nowMs: number | null): { sid: string; expMs: number } | null {
    const raw = String(cookieValue || '');
    if (!raw || raw.length > 512) return null;
    const parts = raw.split('.');
    let sid = '', expRaw = '', sig = '';
    if (parts.length === 4 && parts[0] === 'v1') {
      [, sid, expRaw, sig] = parts;
    } else if (parts.length === 6 && parts[0] === 'v2') {
      const [, s2, e2, role, account, sig2] = parts;
      if (!['viewer', 'operator', 'admin'].includes(role)) return null;
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(account)) return null;
      sid = s2; expRaw = e2; sig = sig2;
    } else return null;
    if (!SID_RE.test(sid) || !SIG_RE.test(sig)) return null;
    if (!/^\d{1,16}$/.test(expRaw)) return null;
    const expMs = Number(expRaw);
    // Already expired needs no revocation entry; far-future expiry is
    // not a session this store could have issued (ttl + clock skew).
    if (!Number.isSafeInteger(expMs)) return null;
    if (nowMs !== null) {
      if (expMs <= nowMs) return null;
      if (expMs > nowMs + this.ttlMs + 5 * 60_000) return null;
    }
    return { sid, expMs };
  }

  /** Create a session. Other devices' sessions stay valid. */
  create(apiToken: string, nowMs: number = Date.now()): string {
    const sid = crypto.randomBytes(32).toString('base64url');
    const expMs = nowMs + this.ttlMs;
    return `v1.${sid}.${expMs}.${sign(apiToken, sid, expMs)}`;
  }

  /** v2 session carrying account+role, signed with that account's token. */
  createFor(account: string, role: SessionIdentity['role'], accountToken: string, nowMs: number = Date.now()): string {
    const sid = crypto.randomBytes(32).toString('base64url');
    const expMs = nowMs + this.ttlMs;
    const payload = `v2.${sid}.${expMs}.${role}.${account}`;
    const sig = crypto.createHmac('sha256', signingKey(accountToken)).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  /**
   * Resolve a cookie to an identity. v1 = primary token (admin).
   * v2 must verify against the named account's own token, so a viewer
   * cannot edit the role field into admin.
   */
  verifyIdentity(
    cookieValue: string,
    primaryToken: string,
    accounts: Array<{ name: string; role: SessionIdentity['role']; token: string }>,
    nowMs: number = Date.now(),
  ): SessionIdentity | null {
    if (primaryToken && this.verify(cookieValue, primaryToken, nowMs)) {
      return { account: 'operator', role: 'admin' };
    }
    this.pruneRevoked(nowMs);
    const parts = String(cookieValue || '').split('.');
    if (parts.length !== 6 || parts[0] !== 'v2') return null;
    const [, sid, expRaw, role, account, presented] = parts;
    const expMs = Number(expRaw);
    if (!sid || !Number.isFinite(expMs) || expMs <= nowMs || this.revoked.has(sid)) return null;
    const acct = accounts.find((a) => a.name === account && a.role === role);
    if (!acct) return null;
    const expected = Buffer.from(crypto.createHmac('sha256', signingKey(acct.token)).update(`v2.${sid}.${expMs}.${role}.${account}`).digest('base64url'));
    const actual = Buffer.from(presented);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    return { account, role: role as SessionIdentity['role'] };
  }

  /** True only for a well-signed, unexpired, non-revoked session. */
  verify(cookieValue: string, apiToken: string, nowMs: number = Date.now()): boolean {
    this.pruneRevoked(nowMs);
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

  /**
   * Revoke the session named by a cookie value (logout, VY-009).
   * Only a strictly-shaped, unexpired session is stored, keyed to its
   * own expiry and pruned after it. When credentials are supplied
   * (the app logout route always does) the signature must verify
   * first, so arbitrary/unsigned sids from the public endpoint can
   * never enter the map. Hard cap with oldest-first eviction bounds
   * memory even under a flood of genuine logouts.
   * Returns true when an entry was recorded.
   */
  revoke(
    cookieValue: string,
    credentials?: {
      primaryToken?: string;
      accounts?: Array<{ name: string; role: SessionIdentity['role']; token: string }>;
    },
    nowMs?: number,
  ): boolean {
    // Expiry is judged only when the caller supplies time/credentials
    // (the app route always does); a bare legacy revoke() still gets
    // strict shape + cap, and its entry is pruned at its own expiry.
    const judgedNow = nowMs ?? (credentials ? Date.now() : null);
    const shape = this.parseSessionShape(cookieValue, judgedNow);
    if (!shape) return false;
    if (credentials && (credentials.primaryToken || (credentials.accounts?.length ?? 0) > 0)) {
      // verifyIdentity checks signature+expiry (and prior revocation:
      // an already-revoked cookie simply stays revoked).
      const identity = this.verifyIdentity(
        cookieValue,
        credentials.primaryToken ?? '',
        credentials.accounts ?? [],
        judgedNow ?? Date.now(),
      );
      if (!identity && !this.revoked.has(shape.sid)) return false;
    }
    if (judgedNow !== null) this.pruneRevoked(judgedNow);
    this.revoked.delete(shape.sid); // refresh insertion order
    this.revoked.set(shape.sid, shape.expMs);
    while (this.revoked.size > Math.max(1, this.maxRevoked)) {
      const oldest = this.revoked.keys().next().value as string;
      this.revoked.delete(oldest);
    }
    return true;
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
export const MAX_RATE_LIMIT_KEYS = 10_000;

export class RateLimiter {
  // Insertion order doubles as LRU order (VY-010): hits refresh a
  // key's position, and a hard cap evicts least-recently-used keys so
  // high-cardinality IPs can never grow the map without bound.
  private readonly buckets = new Map<string, { count: number; resetMs: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys: number = MAX_RATE_LIMIT_KEYS,
  ) {}

  get size(): number {
    return this.buckets.size;
  }

  /** Record an attempt; returns 0 if allowed, else Retry-After seconds. */
  hit(rawKey: string, nowMs: number = Date.now()): number {
    const key = String(rawKey || 'unknown').slice(0, 256);
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetMs <= nowMs) {
      this.buckets.delete(key);
      this.makeRoom(nowMs);
      this.buckets.set(key, { count: 1, resetMs: nowMs + this.windowMs });
      return 0;
    }
    // Refresh LRU position: actively-hit keys survive eviction.
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    bucket.count += 1;
    if (bucket.count > this.limit) {
      return Math.max(1, Math.ceil((bucket.resetMs - nowMs) / 1000));
    }
    return 0;
  }

  /** Peek without recording: retry-after seconds if already over. */
  retryAfter(rawKey: string, nowMs: number = Date.now()): number {
    const bucket = this.buckets.get(String(rawKey || 'unknown').slice(0, 256));
    if (!bucket || bucket.resetMs <= nowMs || bucket.count < this.limit) return 0;
    return Math.max(1, Math.ceil((bucket.resetMs - nowMs) / 1000));
  }

  reset(key: string): void {
    this.buckets.delete(String(key || 'unknown').slice(0, 256));
  }

  /** Expired entries first, then LRU eviction down to the hard cap. */
  private makeRoom(nowMs: number): void {
    const cap = Math.max(1, this.maxKeys);
    if (this.buckets.size < cap) return;
    for (const [k, v] of this.buckets) {
      if (v.resetMs <= nowMs) this.buckets.delete(k);
    }
    while (this.buckets.size >= cap) {
      const oldest = this.buckets.keys().next().value as string;
      this.buckets.delete(oldest);
    }
  }
}

/** RBAC session identity (#135/#136). v1 cookies = primary admin. */
export interface SessionIdentity { account: string; role: 'viewer' | 'operator' | 'admin' }
const ROLE_RANK = { viewer: 1, operator: 2, admin: 3 } as const;
export function roleAtLeast(role: SessionIdentity['role'], required: SessionIdentity['role']): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}
