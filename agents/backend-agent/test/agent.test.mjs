import test from 'node:test';
import assert from 'node:assert/strict';
import { validateServiceSpec, runAgent } from '../src/agent.mjs';

test('validates mandatory /health route in backend spec', async () => {
  assert.equal(validateServiceSpec({ name: 'api', routes: [] }).valid, false);
  const ok = await runAgent({ spec: { name: 'api', routes: [{ method: 'GET', path: '/health' }] } });
  assert.equal(ok.status, 'completed');
});
