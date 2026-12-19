import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCiWorkflow } from '../src/agent.mjs';

test('validates GitHub Actions workflow cron and pinned actions', () => {
  const good = auditCiWorkflow('name: Daily\non:\n  schedule:\n    - cron: "30 0 * * *"\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v4');
  assert.equal(good.valid, true);
  const bad = auditCiWorkflow('name: Daily\non:\n  push:\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v2');
  assert.equal(bad.valid, false);
});
