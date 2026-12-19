import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverTests, runAgent } from '../src/agent.mjs';

test('discovers test files inside repository', async () => {
  const files = discoverTests(process.cwd());
  assert.ok(files.length >= 1);
  const dry = await runAgent({ targetDir: process.cwd(), dryRun: true });
  assert.equal(dry.status, 'completed');
});
