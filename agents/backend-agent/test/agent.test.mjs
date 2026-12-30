import test from 'node:test';
import assert from 'node:assert/strict';
import { validateServiceSpec, runAgent, limitedFetch, setRateLimitRps } from '../src/agent.mjs';

test('validates mandatory /health route in backend spec', async () => {
  assert.equal(validateServiceSpec({ name: 'api', routes: [] }).valid, false);
  const ok = await runAgent({ spec: { name: 'api', routes: [{ method: 'GET', path: '/health' }] } });
  assert.equal(ok.status, 'completed');
});

import { isSecretKey, maskEnvValue, getEnvVar } from '../src/agent.mjs';

test('secret detection covers DATABASE_URL and values are never partially shown', () => {
  for (const k of ['DATABASE_URL', 'REDIS_URL', 'API_KEY', 'AUTH_TOKEN', 'DB_PASSWORD', 'WEBHOOK_SECRET']) {
    assert.equal(isSecretKey(k), true, k);
  }
  assert.equal(maskEnvValue('postgres://user:pass@host/db'), '********');
  process.env.VYNTHERYX_TEST_SECRET = 'hunter2';
  assert.equal(getEnvVar('VYNTHERYX_TEST_SECRET'), 'hunter2');
  delete process.env.VYNTHERYX_TEST_SECRET;
  assert.throws(() => getEnvVar('VYNTHERYX_TEST_SECRET', { required: true }), /Missing required/);
});

test('limitedFetch works without bottleneck dependency', async () => {
  setRateLimitRps(1000);
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true });
  try { assert.equal((await limitedFetch('https://example.invalid')).ok, true); }
  finally { globalThis.fetch = orig; }
});

test('versioned health suffix counts as health route', () => {
  assert.equal(validateServiceSpec({ name: 'api', routes: [{ method: 'GET', path: '/api/v1/health' }] }).valid, true);
  assert.equal(validateServiceSpec({ name: 'api', routes: [{ method: 'GET', path: '/api/v1/healthz' }] }).valid, false);
});

import { auditRoutes } from '../src/agent.mjs';

test('route audit: duplicates, unauthenticated mutations, REST naming', () => {
  const audit = auditRoutes([
    { method: 'GET', path: '/health' },
    { method: 'GET', path: '/users/:id' },
    { method: 'GET', path: '/users/:userId' },
    { method: 'POST', path: '/users' },
    { method: 'DELETE', path: '/users/:id', middleware: ['requireAuth'] },
    { method: 'GET', path: '/getUsers' },
    { method: 'POST', path: '/login' },
  ]);
  assert.equal(audit.duplicates.length, 1);
  assert.deepEqual(audit.unauthenticatedMutations, [{ method: 'POST', path: '/users' }]);
  assert.ok(audit.findings.some((f) => f.rule === 'rest-verb-in-path' && f.path === '/getUsers'));
  // Advisory only: a spec with warnings is still valid when name+health hold.
  const spec = validateServiceSpec({ name: 'api', routes: [
    { method: 'GET', path: '/health', checks: ['db'] }, { method: 'POST', path: '/api/v1/users' },
  ] });
  assert.equal(spec.valid, true);
  assert.equal(spec.warnings.length, 1);
});
