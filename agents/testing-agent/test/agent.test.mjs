import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTestSource, parseTestOutput, discoverTests, runAgent } from '../src/agent.mjs';

test('discovers test files inside repository', async () => {
  const files = discoverTests(process.cwd());
  assert.ok(files.length >= 1);
  const dry = await runAgent({ targetDir: process.cwd(), dryRun: true });
  assert.equal(dry.status, 'completed');
});

test('audit catches tautology, focused and skipped tests', () => {
  const r = auditTestSource("test.only('x', () => { assert.ok(true); });\ntest.skip('y', () => {});");
  assert.ok(r.findings.some((f) => f.rule === 'tautological-assertion'));
  assert.ok(r.findings.some((f) => f.rule === 'focused-test'));
  assert.ok(r.findings.some((f) => f.rule === 'skipped-test'));
});
test('parseTestOutput reads real runner counts', () => {
  assert.deepEqual(parseTestOutput('# tests 5\n# pass 4\n# fail 1\n# skipped 0'), { tests: 5, pass: 4, fail: 1, skipped: 0, todo: null });
});
