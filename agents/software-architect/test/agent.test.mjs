import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCycles, runAgent } from '../src/agent.mjs';

test('detects circular import cycles accurately', async () => {
  const graph = new Map([['a.js', ['b.js']], ['b.js', ['a.js']]]);
  assert.equal(detectCycles(graph).length > 0, true);
  const clean = new Map([['a.js', ['b.js']], ['b.js', []]]);
  assert.equal(detectCycles(clean).length, 0);
  const res = await runAgent({ targetDir: process.cwd() });
  assert.equal(res.status, 'completed');
});
