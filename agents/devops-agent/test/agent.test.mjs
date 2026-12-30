import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCiWorkflow, auditCiWorkflows } from '../src/agent.mjs';

test('validates GitHub Actions workflow cron and pinned actions', () => {
  const good = auditCiWorkflow('name: Daily\non:\n  schedule:\n    - cron: "30 0 * * *"\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v4');
  assert.equal(good.valid, true);
  const bad = auditCiWorkflow('name: Daily\non:\n  push:\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v2');
  assert.equal(bad.valid, false);
});

test('missing permissions/concurrency/timeout are warnings with structured details', () => {
  const res = auditCiWorkflow('name: CI\non: push\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v4');
  assert.equal(res.valid, true);
  assert.ok(res.warnings.some((w) => w.includes('permissions')));
  assert.ok(res.warnings.some((w) => w.includes('concurrency')));
  assert.ok(res.warnings.some((w) => w.includes('timeout-minutes')));
  assert.deepEqual(res.details.actions, [{ action: 'actions/checkout', ref: 'v4', pinning: 'version' }]);

  const hardened = auditCiWorkflow([
    'name: CI', 'on: push', 'permissions:', '  contents: read',
    'concurrency:', '  group: ci-${{ github.ref }}', '  cancel-in-progress: true',
    'jobs:', '  run:', '    timeout-minutes: 15', '    steps:',
    '      - uses: actions/checkout@v4',
  ].join('\n'));
  assert.equal(hardened.valid, true);
  assert.equal(hardened.details.hasPermissions, true);
  assert.equal(hardened.details.hasConcurrency, true);
  assert.deepEqual(hardened.details.timeoutMinutes, [15]);
  assert.deepEqual(hardened.details.writeScopes, []);
});

test('write-all, branch-pinned and unpinned actions are hard issues', () => {
  const res = auditCiWorkflow([
    'name: CI', 'on: push', 'permissions: write-all', 'jobs:', '  run:', '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: some/action@main',
    '      - uses: other/action',
  ].join('\n'));
  assert.equal(res.valid, false);
  assert.ok(res.issues.some((i) => i.includes('write-all')));
  assert.ok(res.issues.some((i) => i.includes('some/action@main')));
  assert.ok(res.issues.some((i) => i.includes('other/action has no @ref')));
});

test('duplicate and shared crons are hinted within and across workflows', () => {
  const one = auditCiWorkflow('name: A\non:\n  schedule:\n    - cron: "0 6 * * *"\n    - cron: "0 6 * * *"\njobs:\n  r:\n    steps:\n      - uses: actions/checkout@v4');
  assert.deepEqual(one.details.duplicateCrons, ['0 6 * * *']);

  const many = auditCiWorkflows([
    { name: 'daily.yml', yaml: 'name: A\non:\n  schedule:\n    - cron: "30 0 * * *"\njobs:\n  r:\n    steps:\n      - uses: actions/checkout@v4' },
    { name: 'report.yml', yaml: 'name: B\non:\n  schedule:\n    - cron: "30 0 * * *"\njobs:\n  r:\n    steps:\n      - uses: actions/checkout@v4' },
  ]);
  assert.deepEqual(many.sharedCrons, [{ cron: '30 0 * * *', workflows: ['daily.yml', 'report.yml'] }]);
  assert.ok(many.hints[0].includes('stagger'));
});
