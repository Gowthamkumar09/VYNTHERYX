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

export function validateServiceSpec(spec = {}) {
  const errors = [];
  if (!spec.name || typeof spec.name !== 'string') errors.push('Service name is required');
  const routes = Array.isArray(spec.routes) ? spec.routes : [];
  if (!routes.some((r) => r.path === '/health')) errors.push('Service must declare a /health route');
  return { valid: errors.length === 0, errors };
}

/**
 * Rate limiting utilities for outbound HTTP requests.
 *
 * The limiter respects a configurable maximum requests‑per‑second (RPS).
 * The default is 10 RPS, but can be overridden via the environment variable
 * `BACKEND_AGENT_MAX_RPS`.
 *
 * The implementation uses the `bottleneck` library, which provides a robust
 * token‑bucket style limiter with promise‑based scheduling.
 */
let _limiter = null;

/** Initialise (or re‑initialise) the global limiter based on the current env. */
function _initLimiter() {
  const maxRpsEnv = getEnvVar('BACKEND_AGENT_MAX_RPS', { default: '10' });
  const maxRps = Number.parseInt(maxRpsEnv, 10);
  const safeRps = Number.isFinite(maxRps) && maxRps > 0 ? maxRps : 10;
  // Bottleneck's `minTime` is the minimum time between two jobs in ms.
  const minTime = Math.ceil(1000 / safeRps);
  // Lazy‑require to avoid pulling the dependency unless needed.
  const Bottleneck = require('bottleneck');
  _limiter = new Bottleneck({ minTime, maxConcurrent: safeRps });
}

/** Public API to adjust the RPS at runtime. */
export function setRateLimitRps(rps) {
  if (!Number.isFinite(rps) || rps <= 0) {
    throw new Error('Rate limit RPS must be a positive number');
  }
  const Bottleneck = require('bottleneck');
  _limiter = new Bottleneck({ minTime: Math.ceil(1000 / rps), maxConcurrent: rps });
}

/** Ensure the limiter is ready before any request. */
function _ensureLimiter() {
  if (!_limiter) {
    _initLimiter();
  }
}

/**
 * Perform a fetch request that is automatically throttled by the global limiter.
 *
 * @param {string|URL} url - Destination URL.
 * @param {object} [options] - Fetch options.
 * @returns {Promise<Response>} - The fetch response promise.
 */
export async function limitedFetch(url, options) {
  _ensureLimiter();
  // `schedule` returns a promise that resolves with the result of the wrapped function.
  return _limiter.schedule(() => fetch(url, options));
}

export async function runAgent(input = {}) {
  const spec = input.spec || { name: 'vyntrix-service', routes: [{ method: 'GET', path: '/health' }] };
  const validation = validateServiceSpec(spec);
  return { status: validation.valid ? 'completed' : 'failed', validation, endpointsCount: (spec.routes || []).length };
}
