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

export async function runAgent(input = {}) {
  const spec = input.spec || { name: 'vyntrix-service', routes: [{ method: 'GET', path: '/health' }] };
  const validation = validateServiceSpec(spec);
  return { status: validation.valid ? 'completed' : 'failed', validation, endpointsCount: (spec.routes || []).length };
}
