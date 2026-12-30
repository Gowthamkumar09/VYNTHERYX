import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixRoutes, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

/*
 * Secure environment variable handling.
 * Values are never logged — not even partially. Only the key name and
 * whether it is present may appear in logs.
 */

const SECRET_NAME =
  /(key|secret|token|password|passwd|pwd|credential|auth|dsn|private|database_url|redis_url|mongodb|connection_string|webhook)/i;

/** True when an env var name likely holds a secret (incl. DATABASE_URL). */
export function isSecretKey(key) {
  return SECRET_NAME.test(String(key));
}

/** Constant mask; reveals nothing about the value, not even its edges. */
export function maskEnvValue(value) {
  return value === undefined || value === null || value === ''
    ? '(unset)'
    : '********';
}

export function getEnvVar(key, { default: def = undefined, required = false } = {}) {
  const raw = process.env[key];
  if (required && (raw === undefined || raw === null || raw === '')) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return raw !== undefined ? raw : def;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PUBLIC_PATH = /(^|\/)(health|healthz|login|register|signup|sign-in|auth\/login|auth\/register)(\/|$)/i;
const VERB_SEGMENT = /^(get|create|update|delete|remove|add|edit|fetch|list|retrieve|insert|save|set|do|handle)[-_]?[A-Z0-9]/;

/**
 * Route-table audit: duplicate routes (param names normalized, so
 * /users/:id and /users/:userId collide), mutating routes with no auth hint
 * (auth flag, middleware or handler name mentioning auth/guard/session), and
 * REST naming problems (verbs in paths, camelCase/underscore segments).
 * Findings are advisory warnings — they never change spec validity alone.
 */
export function auditRoutes(routes = [], context = {}) {
  const list = Array.isArray(routes) ? routes : [];
  // Inherited auth (round 6 context): a global auth middleware / default
  // auth flag on the spec covers every route unless the route explicitly
  // opts out with public: true. A global logger does not count.
  const inheritedAuth = context.auth === true || context.defaultAuth === true
    || /auth|guard|session|permission|admin/i.test(
      [].concat(context.globalMiddleware || [], context.middleware || []).join(' '));
  const findings = [];
  const seen = new Map();
  const duplicates = [];
  const unauthenticatedMutations = [];
  for (const r of list) {
    const method = String(r?.method || 'GET').toUpperCase();
    const rawPath = String(r?.path || '').split('?')[0];
    const normPath = rawPath.replace(/\/$/, '') || '/';
    const shape = normPath.replace(/:[^/]+/g, ':param').replace(/\{[^}]+\}/g, ':param');
    const key = `${method} ${shape}`;
    if (seen.has(key)) {
      duplicates.push({ method, path: normPath, firstPath: seen.get(key) });
      findings.push({ rule: 'duplicate-route', severity: 'high', method, path: normPath, message: `Duplicate route ${method} ${normPath} (same shape as ${seen.get(key)}); the later handler may never run.` });
    } else seen.set(key, normPath);

    const authHint = r?.auth === true || r?.authenticated === true || r?.requiresAuth === true
      || /auth|guard|session|permission|admin/i.test([].concat(r?.middleware || [], r?.handler || '').join(' '))
      || (inheritedAuth && r?.public !== true);
    if (MUTATING.has(method) && r?.public === true && !PUBLIC_PATH.test(normPath)) {
      findings.push({ rule: 'public-mutating-route', severity: 'high', method, path: normPath, message: `${method} ${normPath} is explicitly public and mutates state${inheritedAuth ? ', opting out of the inherited global auth' : ''}; confirm anonymous writes are intended.` });
    }
    if (MUTATING.has(method) && !authHint && r?.public !== true && !PUBLIC_PATH.test(normPath)) {
      unauthenticatedMutations.push({ method, path: normPath });
      findings.push({ rule: 'mutating-route-no-auth', severity: 'high', method, path: normPath, message: `${method} ${normPath} mutates state with no auth hint (auth flag/middleware); confirm it is intentionally public.` });
    }

    for (const segment of normPath.split('/').filter(Boolean)) {
      if (segment.startsWith(':') || segment.startsWith('{') || /^v\d+$/.test(segment)) continue;
      if (VERB_SEGMENT.test(segment)) {
        findings.push({ rule: 'rest-verb-in-path', severity: 'low', method, path: normPath, message: `Path segment "${segment}" contains a verb; REST paths name resources, the method is the verb.` });
      } else if (/[A-Z]/.test(segment) || segment.includes('_')) {
        findings.push({ rule: 'rest-naming', severity: 'low', method, path: normPath, message: `Path segment "${segment}" is not kebab-case; use lowercase hyphenated resource names.` });
      }
    }
    if (rawPath.length > 1 && rawPath.endsWith('/')) {
      findings.push({ rule: 'rest-trailing-slash', severity: 'low', method, path: normPath, message: `Route ${method} ${rawPath} ends with a trailing slash; pick one canonical form.` });
    }
  }
  for (const r of list) { const m = String(r?.method || 'GET').toUpperCase(); const p = String(r?.path || ''); if (m === 'GET' && /(^|\/)(delete|remove|update|create|destroy)(\/|$)/i.test(p)) findings.push({ rule: 'get-mutating-route', severity: 'high', method: m, path: p, message: `GET ${p} mutates state; GET must be safe/idempotent (prefetchers and crawlers will trigger it).` }); }
  for (const r of list) { const m = String(r?.method || 'GET').toUpperCase(); const p = String(r?.path || ''); const segs = p.split('/').filter(Boolean); const last = segs[segs.length - 1] || ''; if (m === 'GET' && /s$/.test(last) && !last.startsWith(':') && r?.pagination !== true && r?.paginated !== true) findings.push({ rule: 'list-route-no-pagination', severity: 'medium', method: m, path: p, message: `GET ${p} looks like a collection with no pagination declared; unbounded lists DoS the service as data grows.` }); }
  for (const r of list) { const p = String(r?.path || ''); if (p && !/^\/api\/v\d+\//.test(p) && !/\/health$/.test(p)) findings.push({ rule: 'unversioned-route', severity: 'low', method: String(r?.method || 'GET').toUpperCase(), path: p, message: `${p} is not under /api/vN/; unversioned routes cannot evolve without breaking clients.` }); }
  for (const r of list) { const m = String(r?.method || 'GET').toUpperCase(); const p = String(r?.path || ''); if (m === 'DELETE' && r?.idempotent !== true && r?.idempotencyKey !== true) findings.push({ rule: 'delete-no-idempotency', severity: 'low', method: m, path: p, message: `DELETE ${p} declares no idempotency contract; retried deletes should return the same result, not 404-then-500.` }); }
  if (context.cors === '*' || context.cors?.origin === '*') findings.push({ rule: 'wildcard-cors-spec', severity: 'high', method: '*', path: '*', message: 'Spec declares wildcard CORS origin; any site can call this API from a browser. Allowlist explicit origins.' });
  for (const r of list) { const p = String(r?.path || ''); if (/\/health$/.test(p) && !(Array.isArray(r?.checks) && r.checks.length)) findings.push({ rule: 'health-shallow', severity: 'low', method: String(r?.method || 'GET').toUpperCase(), path: p, message: `${p} declares no dependency checks; a shallow health route reports ok while the DB is down.` }); }
  // Route shadowing: an earlier param route (GET /users/:id) swallows a
  // later static sibling (GET /users/me) in first-match routers.
  const normalized = list.map((r) => ({
    method: String(r?.method || 'GET').toUpperCase(),
    path: (String(r?.path || '').split('?')[0].replace(/\/$/, '') || '/'),
  }));
  normalized.forEach((later, j) => {
    const laterSegs = later.path.split('/').filter(Boolean);
    if (laterSegs.some((s) => s.startsWith(':') || s.startsWith('{'))) return;
    for (let i = 0; i < j; i += 1) {
      const earlier = normalized[i];
      if (earlier.method !== later.method) continue;
      const earlierSegs = earlier.path.split('/').filter(Boolean);
      if (earlierSegs.length !== laterSegs.length) continue;
      const shadows = earlierSegs.every((seg, k) => seg === laterSegs[k]
        || seg.startsWith(':') || seg.startsWith('{'));
      const hasParam = earlierSegs.some((seg) => seg.startsWith(':') || seg.startsWith('{'));
      if (shadows && hasParam && earlier.path !== later.path) {
        findings.push({
          rule: 'route-shadowed', severity: 'high', method: later.method, path: later.path,
          message: `${later.method} ${later.path} is shadowed by earlier ${earlier.method} ${earlier.path}; register static routes before param routes.`,
        });
        break;
      }
    }
  });
  return { routesAudited: list.length, findings, duplicates, unauthenticatedMutations };
}

export function validateServiceSpec(spec = {}) {
  const errors = [];
  if (!spec.name || typeof spec.name !== 'string') errors.push('Service name is required');
  const routes = Array.isArray(spec.routes) ? spec.routes : [];
  const isHealth = (r) => { const p = String(r?.path || '').split('?')[0].replace(/\/$/, ''); return p === '/health' || p.endsWith('/health'); };
  if (!routes.some(isHealth)) errors.push('Service must declare a /health route (versioned suffix like /api/v1/health counts)');
  const routeAudit = auditRoutes(routes, spec);
  return { valid: errors.length === 0, errors, warnings: routeAudit.findings.map((f) => f.message), routeAudit };
}

/**
 * Rate limiting utilities for outbound HTTP requests (no external deps).
 * Simple FIFO queue enforcing minimum spacing between request starts.
 */
let _minTimeMs = 100;
let _queue = Promise.resolve();
let _lastStart = 0;

function _configureLimiter(rps) {
  const safe = Number.isFinite(rps) && rps > 0 ? rps : 10;
  _minTimeMs = Math.ceil(1000 / safe);
}
_configureLimiter(Number.parseInt(getEnvVar('BACKEND_AGENT_MAX_RPS', { default: '10' }), 10));

export function setRateLimitRps(rps) {
  if (!Number.isFinite(rps) || rps <= 0) throw new Error('Rate limit RPS must be a positive number');
  _configureLimiter(rps);
}

export function limitedFetch(url, options) {
  const run = async () => {
    const wait = Math.max(0, _lastStart + _minTimeMs - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    _lastStart = Date.now();
    return fetch(url, options);
  };
  const result = _queue.then(run, run);
  _queue = result.then(() => {}, () => {});
  return result;
}

export async function runAgent(input = {}) {
  const spec = input.spec || {};
  const validation = validateServiceSpec(spec);
  const result = { status: validation.valid ? 'completed' : 'failed', validation, routeAudit: validation.routeAudit, endpointsCount: (spec.routes || []).length };
  if (input.fix) {
    const fix = autofixRoutes(spec.routes || []);
    const before = [...validation.routeAudit.findings,
      ...(validation.errors.some((e) => /health/i.test(e)) ? [{ rule: 'missing-health-route' }, { rule: 'health-shallow' }] : [])];
    const revalidation = validateServiceSpec({ ...spec, routes: fix.fixedRoutes });
    const after = [...revalidation.routeAudit.findings,
      ...(revalidation.errors.some((e) => /health/i.test(e)) ? [{ rule: 'missing-health-route' }] : [])];
    result.fix = { ...fix, verification: verifyFix(before, after, fix.applied) };
  }
  return result;
}
