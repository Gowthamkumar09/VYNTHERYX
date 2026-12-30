import { loadManifest } from '../../_shared/validate-manifest.mjs';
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

export function validateServiceSpec(spec = {}) {
  const errors = [];
  if (!spec.name || typeof spec.name !== 'string') errors.push('Service name is required');
  const routes = Array.isArray(spec.routes) ? spec.routes : [];
  const isHealth = (r) => { const p = String(r?.path || '').split('?')[0].replace(/\/$/, ''); return p === '/health' || p.endsWith('/health'); };
  if (!routes.some(isHealth)) errors.push('Service must declare a /health route (versioned suffix like /api/v1/health counts)');
  return { valid: errors.length === 0, errors };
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
  return { status: validation.valid ? 'completed' : 'failed', validation, endpointsCount: (spec.routes || []).length };
}
