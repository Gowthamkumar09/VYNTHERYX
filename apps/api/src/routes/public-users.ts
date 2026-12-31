import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { parseCookie } from '../security/operator-session.js';

export const PUBLIC_COOKIE = 'vyntheryx_public';
const TTL = 7 * 24 * 60 * 60 * 1000;
type Kind = 'guest' | 'account';
type Identity = { id: string; kind: Kind; email?: string; name: string };
type Runtime = any;

const guide = [
  { title: '1. Start as guest or create account', body: 'Guest is instant demo. Account keeps your isolated demo missions on this host. Neither gives operator, provider-key, publishing, or GitHub write access.' },
  { title: '2. Write one clear mission', body: 'State problem, desired result, constraints, and how success can be tested. Example: Add input validation with tests; do not change public API.' },
  { title: '3. Read the agent plan', body: 'VYNTHERYX suggests specialist agents and stages: understand, design, implement, test, security review, evidence. Public demo plans only; it does not execute code.' },
  { title: '4. Demand evidence', body: 'Real completion needs a real diff, passing tests/typecheck, build artifact, and verified commit. A green label alone is not proof.' },
  { title: '5. Use Issue Scout safely', body: 'Scout shows public external issues. Running solver/comments is operator-only to prevent spam and misuse of the owner GitHub token.' },
  { title: 'Limits', body: 'Guest: 3 demo missions/day. Account: 10/day. Free host storage can reset on restart/redeploy. Never enter passwords reused elsewhere, API keys, tokens, or private code.' },
];

function secret(runtime: Runtime): string {
  return process.env.VYNTHERYX_PUBLIC_SESSION_SECRET || runtime.config.apiToken || '';
}
function sign(runtime: Runtime, payload: string): string {
  return crypto.createHmac('sha256', crypto.createHash('sha256').update(`public:${secret(runtime)}`).digest()).update(payload).digest('base64url');
}
function mint(runtime: Runtime, id: Identity): string {
  const body = Buffer.from(JSON.stringify({ ...id, exp: Date.now() + TTL })).toString('base64url');
  return `${body}.${sign(runtime, body)}`;
}
function verify(runtime: Runtime, value: string): Identity | null {
  const [body, sig] = value.split('.');
  if (!body || !sig || !secret(runtime)) return null;
  const expected = sign(runtime, body);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.id || !['guest','account'].includes(p.kind) || p.exp <= Date.now()) return null;
    return { id: String(p.id), kind: p.kind, email: p.email, name: String(p.name || 'Guest') };
  } catch { return null; }
}
function setCookie(req: FastifyRequest, reply: FastifyReply, runtime: Runtime, value: string, maxAge = TTL / 1000) {
  const secure = runtime.config.isProduction || req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
  reply.header('Set-Cookie', `${PUBLIC_COOKIE}=${encodeURIComponent(value)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
function identity(req: FastifyRequest, runtime: Runtime): Identity | null {
  return verify(runtime, parseCookie(req.headers.cookie, PUBLIC_COOKIE));
}
function csrf(req: FastifyRequest, reply: FastifyReply): boolean {
  if (req.headers['x-vyntheryx-public'] === '1') return true;
  reply.code(403).send({ code: 'CSRF', error: 'Missing public-session header' });
  return false;
}
function clean(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): string {
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function passwordOk(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function plan(goal: string) {
  const lower = goal.toLowerCase();
  const agents = ['Software Architect', 'Security Reviewer', 'Test Engineer'];
  if (/python|data|ml|ai/.test(lower)) agents.unshift('Python Engineer');
  else if (/java/.test(lower)) agents.unshift('Java Engineer');
  else if (/c\+\+/.test(lower)) agents.unshift('C++ Engineer');
  else if (/\bc\b|embedded|firmware/.test(lower)) agents.unshift('C Engineer');
  else agents.unshift('TypeScript Engineer');
  return {
    agents,
    steps: ['Clarify acceptance criteria and constraints', 'Inspect relevant files before proposing changes', 'Implement smallest safe slice', 'Add/run tests and typecheck', 'Security and regression review', 'Attach diff, test output, build hash, verified commit'],
    evidence: ['Real diff', 'Passing tests/typecheck', 'Hashed build artifact', 'Verified commit'],
    execution: 'demo-plan-only',
  };
}

export function registerPublicUserRoutes(app: FastifyInstance, runtime: Runtime) {
  const db = runtime.store.db;
  const attempts = new Map<string, number[]>();
  const limited = (key: string, max = 10) => {
    const now = Date.now();
    const rows = (attempts.get(key) ?? []).filter((t) => now - t < 15 * 60 * 1000);
    rows.push(now); attempts.set(key, rows);
    return rows.length > max;
  };
  const unavailable = (reply: FastifyReply) => reply.code(503).send({ code: 'PUBLIC_AUTH_UNAVAILABLE', error: 'Public login is not configured on this host' });

  app.get('/api/v1/public/guide', async () => ({ guide, quotas: { guestPerDay: 3, accountPerDay: 10 }, execution: 'demo-plan-only' }));
  app.get('/api/v1/public/me', async (req, reply) => {
    const me = identity(req, runtime);
    if (!me) return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'Login or continue as guest' });
    return { user: me, operator: false, githubWrite: false };
  });
  app.post('/api/v1/public/guest', async (req, reply) => {
    if (!csrf(req, reply)) return;
    if (!secret(runtime)) return unavailable(reply);
    if (limited(`guest:${req.ip}`, 20)) return reply.code(429).send({ code: 'RATE_LIMITED', error: 'Too many guest sessions; retry later' });
    const user: Identity = { id: `guest_${crypto.randomUUID()}`, kind: 'guest', name: 'Guest' };
    setCookie(req, reply, runtime, mint(runtime, user));
    return { user, guide };
  });
  app.post('/api/v1/public/register', async (req, reply) => {
    if (!csrf(req, reply)) return;
    if (!secret(runtime)) return unavailable(reply);
    const body = (req.body ?? {}) as any;
    const email = clean(body.email, 254).toLowerCase();
    const name = clean(body.name, 80) || email.split('@')[0];
    const password = String(body.password ?? '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10 || password.length > 200)
      return reply.code(400).send({ code: 'VALIDATION_ERROR', error: 'Use a valid email and a password of at least 10 characters' });
    if (limited(`register:${req.ip}:${email}`, 5)) return reply.code(429).send({ code: 'RATE_LIMITED', error: 'Too many attempts; retry later' });
    const user: Identity = { id: `user_${crypto.randomUUID()}`, kind: 'account', email, name };
    try {
      db.prepare('INSERT INTO public_users (id,email,name,password_hash,created_at) VALUES (?,?,?,?,?)')
        .run(user.id, email, name, hashPassword(password), new Date().toISOString());
    } catch {
      return reply.code(409).send({ code: 'CONFLICT', error: 'Account could not be created' });
    }
    setCookie(req, reply, runtime, mint(runtime, user));
    return reply.code(201).send({ user, guide });
  });
  app.post('/api/v1/public/login', async (req, reply) => {
    if (!csrf(req, reply)) return;
    if (!secret(runtime)) return unavailable(reply);
    const body = (req.body ?? {}) as any;
    const email = clean(body.email, 254).toLowerCase();
    const password = String(body.password ?? '');
    if (limited(`login:${req.ip}:${email}`, 10)) return reply.code(429).send({ code: 'RATE_LIMITED', error: 'Too many attempts; retry later' });
    const row = db.prepare('SELECT id,email,name,password_hash FROM public_users WHERE email=?').get(email) as any;
    // Run scrypt either way to reduce account-enumeration timing signal.
    const ok = passwordOk(password, row?.password_hash || hashPassword('not-a-real-password', '00'.repeat(16)));
    if (!row || !ok) return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'Invalid email or password' });
    const user: Identity = { id: row.id, kind: 'account', email: row.email, name: row.name };
    setCookie(req, reply, runtime, mint(runtime, user));
    return { user, guide };
  });
  app.delete('/api/v1/public/session', async (req, reply) => {
    if (!csrf(req, reply)) return;
    setCookie(req, reply, runtime, '', 0);
    return { user: null };
  });
  app.get('/api/v1/public/missions', async (req, reply) => {
    const me = identity(req, runtime);
    if (!me) return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'Login or continue as guest' });
    const rows = db.prepare('SELECT id,title,goal,status,plan_json,created_at FROM public_missions WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(me.id) as any[];
    return { missions: rows.map((r) => ({ ...r, plan: JSON.parse(r.plan_json), plan_json: undefined })) };
  });
  app.post('/api/v1/public/missions', async (req, reply) => {
    if (!csrf(req, reply)) return;
    const me = identity(req, runtime);
    if (!me) return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'Login or continue as guest' });
    const body = (req.body ?? {}) as any;
    const title = clean(body.title, 120);
    const goal = clean(body.goal, 2000);
    if (title.length < 3 || goal.length < 10) return reply.code(400).send({ code: 'VALIDATION_ERROR', error: 'Title and a clear goal (10+ characters) required' });
    const quota = me.kind === 'guest' ? 3 : 10;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const ipHash = crypto.createHash('sha256').update(String(req.ip || 'unknown')).digest('hex');
    const count = db.prepare('SELECT COUNT(*) AS n FROM public_missions WHERE created_at>=? AND (user_id=? OR ip_hash=?)').get(since, me.id, ipHash) as any;
    if (Number(count.n) >= quota) return reply.code(429).send({ code: 'QUOTA_EXCEEDED', error: `Daily demo mission quota reached (${quota})` });
    const mission = { id: crypto.randomUUID(), title, goal, status: 'planned-demo', plan: plan(goal), created_at: new Date().toISOString() };
    db.prepare('INSERT INTO public_missions (id,user_id,ip_hash,title,goal,status,plan_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(mission.id, me.id, ipHash, title, goal, mission.status, JSON.stringify(mission.plan), mission.created_at);
    return reply.code(201).send({ mission, quota: { limit: quota, used: Number(count.n) + 1 } });
  });
  app.delete('/api/v1/public/missions/:id', async (req, reply) => {
    if (!csrf(req, reply)) return;
    const me = identity(req, runtime);
    if (!me) return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'Login or continue as guest' });
    const result = db.prepare('DELETE FROM public_missions WHERE id=? AND user_id=?').run((req.params as any).id, me.id) as any;
    if (!result.changes) return reply.code(404).send({ code: 'NOT_FOUND', error: 'Mission not found' });
    return { deleted: true };
  });
}
