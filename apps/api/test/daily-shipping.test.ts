import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  canStartDiscovery,
  canStartTask,
  allocateMissionStageSlots,
  canStartWithMissionReserve,
  missionOutcomeDecision,
  nextMissionStageIndex,
  isMissionTask,
  missionReserveMs,
  orderMissionFirst,
  shouldRepairRetry,
  dailyBudgetMs,
  dailyRunOutcome,
  formatElapsed,
  shouldCommitDailyReport,
  shouldCountTestFailure,
  shouldRunCoreReview,
  syntaxCheckTargets,
  shouldSkipBaselineTest,
} from '../src/engine/daily-engineering.js';
import {
  resolvePythonCommand,
  verifyMultiLanguageApplication,
} from '../src/engine/app-factory.js';

test('guardrail rejection before any test runs is not a test failure', () => {
  // 2026-12-28 report read "Tests Executed: 0 (Passed: 0, Failed: 1)"
  // because the task catch counted every failure as a failed test run.
  assert.equal(
    shouldCountTestFailure({
      executedBefore: 0,
      passedBefore: 0,
      executedNow: 0,
      passedNow: 0,
    }),
    false,
  );
});

test('verification that ran and did not pass is a test failure', () => {
  assert.equal(
    shouldCountTestFailure({
      executedBefore: 1,
      passedBefore: 1,
      executedNow: 2,
      passedNow: 1,
    }),
    true,
  );
});

test('commit failure after green verification is not a test failure', () => {
  assert.equal(
    shouldCountTestFailure({
      executedBefore: 0,
      passedBefore: 0,
      executedNow: 1,
      passedNow: 1,
    }),
    false,
  );
});

test('daily report is committed in Actions / when opted in, not locally by default', () => {
  assert.equal(shouldCommitDailyReport({ GITHUB_ACTIONS: 'true' }), true);
  assert.equal(
    shouldCommitDailyReport({ VYNTHERYX_COMMIT_DAILY_REPORT: '1' }),
    true,
  );
  assert.equal(shouldCommitDailyReport({}), false);
});

test('no provider key fails loudly instead of silent success', () => {
  const outcome = dailyRunOutcome({
    providerConfigured: false,
    reportStatus: 'failed',
    commitsVerified: 0,
    reportCommitted: false,
  });
  assert.equal(outcome.exitCode, 1);
  assert.match(outcome.reason, /No AI provider key/);
});

test('green run with nothing shipped fails', () => {
  const outcome = dailyRunOutcome({
    providerConfigured: true,
    reportStatus: 'partial',
    commitsVerified: 0,
    reportCommitted: false,
  });
  assert.equal(outcome.exitCode, 1);
  assert.match(outcome.reason, /shipped nothing/);
});

test('committed daily report counts as shipped', () => {
  const outcome = dailyRunOutcome({
    providerConfigured: true,
    reportStatus: 'partial',
    commitsVerified: 1,
    reportCommitted: true,
  });
  assert.equal(outcome.exitCode, 0);
});

test('failed report status fails even with a report commit attempt', () => {
  const outcome = dailyRunOutcome({
    providerConfigured: true,
    reportStatus: 'failed',
    commitsVerified: 0,
    reportCommitted: false,
  });
  assert.equal(outcome.exitCode, 1);
});

test('python verification resolves python3 on Linux runners', async () => {
  const cmd = await resolvePythonCommand();
  assert.ok(cmd.length > 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-py-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.py'), 'def add(a, b):\n    return a + b\n');
    fs.writeFileSync(path.join(dir, 'src', '__init__.py'), '');
    fs.writeFileSync(path.join(dir, 'tests', '__init__.py'), '');
    fs.writeFileSync(
      path.join(dir, 'tests', 'test_app.py'),
      'import unittest\nimport sys, os\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))\nfrom app import add\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n',
    );
    const res = await verifyMultiLanguageApplication(dir, 'python');
    assert.equal(res.buildOk, true, res.buildLog);
    assert.equal(res.testOk, true, res.testLog);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('daily budget defaults to 20min and honours env override', () => {
  assert.equal(dailyBudgetMs({}), 20 * 60_000);
  assert.equal(dailyBudgetMs({ VYNTHERYX_DAILY_BUDGET_MS: '600000' }), 600_000);
  assert.equal(dailyBudgetMs({ VYNTHERYX_DAILY_BUDGET_MS: '5' }), 20 * 60_000);
  assert.equal(dailyBudgetMs({ VYNTHERYX_DAILY_BUDGET_MS: 'junk' }), 20 * 60_000);
});

test('canStartTask stops starting tasks near the budget', () => {
  assert.equal(canStartTask(0, 720_000), true);
  assert.equal(canStartTask(600_000, 720_000), true);
  assert.equal(canStartTask(660_000, 720_000), false);
  assert.equal(canStartTask(720_000, 720_000), false);
});

test('formatElapsed renders mm:ss for progress logs', () => {
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(65_000), '01:05');
  assert.equal(formatElapsed(12 * 60_000), '12:00');
});

test('baseline test skipped only in CI unless opted back in', () => {
  assert.equal(shouldSkipBaselineTest({ CI: 'true' }), true);
  assert.equal(
    shouldSkipBaselineTest({ CI: 'true', VYNTHERYX_DAILY_BASELINE_TEST: '1' }),
    false,
  );
  assert.equal(shouldSkipBaselineTest({}), false);
});

test('mission-first ordering beats ML score (run #17 regression)', () => {
  const mlOrdered = [
    { title: 'Add manifest cache invalidation' },
    { title: 'Add manifest tests' },
    { title: '[Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect' },
    { title: 'Self-improve queue status', missionId: undefined },
  ];
  const ordered = orderMissionFirst(mlOrdered);
  assert.match(ordered[0].title, /^\[Mission\]/);
  assert.deepEqual(
    ordered.slice(1).map((t) => t.title),
    ['Add manifest cache invalidation', 'Add manifest tests', 'Self-improve queue status'],
  );
  assert.equal(isMissionTask({ title: 'Stage task', missionId: 'm1' }), true);
  assert.equal(isMissionTask({ title: 'Ordinary issue' }), false);
});

test('mission budget reserve blocks non-mission tasks eating the slice', () => {
  const budget = 12 * 60_000;
  assert.equal(missionReserveMs(0, budget), 0);
  assert.equal(missionReserveMs(1, budget), 4 * 60_000);
  assert.equal(missionReserveMs(9, 20 * 60_000), Math.floor((20 * 60_000 * 2) / 3)); // capped at 2/3
  // 6min elapsed, 6min left, 4min reserve -> non-mission may start.
  assert.equal(canStartWithMissionReserve(360_000, budget, 1, false), true);
  // 8min elapsed, 4min left = reserve -> non-mission deferred, mission runs.
  assert.equal(canStartWithMissionReserve(480_000, budget, 1, false), false);
  assert.equal(canStartWithMissionReserve(480_000, budget, 1, true), true);
  assert.equal(canStartWithMissionReserve(480_000, budget, 0, false), true);
});

test('repair retry capped so one failing task cannot eat the run', () => {
  const budget = 12 * 60_000;
  assert.equal(shouldRepairRetry({ taskElapsedMs: 60_000, runElapsedMs: 120_000, budgetMs: budget, taskIsMission: false }), true);
  // Run #17 task 1 shape: ~4min already spent -> no second attempt.
  assert.equal(shouldRepairRetry({ taskElapsedMs: 243_000, runElapsedMs: 300_000, budgetMs: budget, taskIsMission: false }), false);
  // Mission gets the larger cap, still bounded.
  assert.equal(shouldRepairRetry({ taskElapsedMs: 243_000, runElapsedMs: 300_000, budgetMs: budget, taskIsMission: true }), true);
  assert.equal(shouldRepairRetry({ taskElapsedMs: 400_000, runElapsedMs: 450_000, budgetMs: budget, taskIsMission: true }), false);
  // Near budget end nobody retries.
  assert.equal(shouldRepairRetry({ taskElapsedMs: 10_000, runElapsedMs: 660_000, budgetMs: budget, taskIsMission: true }), false);
});

test('syntax check targets every changed plain-JS file, imported or not', () => {
  // 2026-12-28: truncated duplicate-code-scanner.mjs shipped and
  // closed #51 because typecheck skips agents/*.mjs and no test
  // imported the file, so nothing parsed it before commit.
  assert.deepEqual(
    syntaxCheckTargets([
      'agents/_shared/duplicate-code-scanner.mjs',
      'apps/api/src/engine/daily-engineering.ts',
      'apps/web/src/App.tsx',
      'scripts/run-agent-tests.mjs',
      'legacy/tool.cjs',
      'README.md',
    ]),
    [
      'agents/_shared/duplicate-code-scanner.mjs',
      'scripts/run-agent-tests.mjs',
      'legacy/tool.cjs',
    ],
  );
});

test('all mission stages run before seeded issues (fast completion)', () => {
  const tasks = [
    { title: '[Mission] A', sourceIssueNumber: 52 },
    { title: '[Mission] B', sourceIssueNumber: 53 },
    { title: 'issue 45', sourceIssueNumber: 45 },
    { title: 'issue 41', sourceIssueNumber: 41 },
    { title: 'issue 54', sourceIssueNumber: 54 },
  ];
  assert.deepEqual(orderMissionFirst(tasks).map((x) => x.title),
    ['[Mission] A', '[Mission] B', 'issue 45', 'issue 41', 'issue 54']);
});

test('mission stage allocation leaves only 2 seeded slots', () => {
  assert.equal(allocateMissionStageSlots(10, 4), 4); // whole 4-stage mission
  assert.equal(allocateMissionStageSlots(10, 20), 8);
  assert.equal(allocateMissionStageSlots(3, 4), 2);
  assert.equal(allocateMissionStageSlots(10, 0), 0);
});

test('verified mission progress is saved, never repeated', () => {
  // Budget deferred stage 3 after stages 1-2 verified: requeue at 3.
  const partial = missionOutcomeDecision({
    startIndex: 0, totalStages: 4, attempted: 2, planned: 4,
    verifiedStageIndexes: [0, 1],
  });
  assert.equal(partial.status, 'queued');
  assert.equal(partial.nextTaskIndex, 2);
  // One stage failed, later verified: retry from first unverified.
  assert.equal(nextMissionStageIndex(0, [1, 2], 4), 0);
  const retry = missionOutcomeDecision({
    startIndex: 0, totalStages: 4, attempted: 3, planned: 3,
    verifiedStageIndexes: [1, 2],
  });
  assert.equal(retry.status, 'queued');
  assert.equal(retry.nextTaskIndex, 0);
  // All verified -> done; none verified + all attempted -> failed.
  assert.equal(missionOutcomeDecision({
    startIndex: 2, totalStages: 4, attempted: 2, planned: 2,
    verifiedStageIndexes: [2, 3],
  }).status, 'done');
  assert.equal(missionOutcomeDecision({
    startIndex: 0, totalStages: 4, attempted: 4, planned: 4,
    verifiedStageIndexes: [],
  }).status, 'failed');
  // Nothing attempted (budget) -> queued untouched, not failed.
  assert.equal(missionOutcomeDecision({
    startIndex: 1, totalStages: 4, attempted: 0, planned: 3,
    verifiedStageIndexes: [],
  }).status, 'queued');
});

test('self-improve filler never outranks seeded issues or missions', () => {
  // 2026-12-31 run: ML order interleaved invented filler ahead of
  // seeded #41/#54; budget died after 2 tasks, real issues unrun.
  const tasks = [
    { title: '[Mission] secrets', sourceIssueNumber: 52 },
    { title: 'filler duplicate scanner' },
    { title: '[Mission] errors', sourceIssueNumber: 53 },
    { title: 'filler autofix' },
    { title: 'issue 41', sourceIssueNumber: 41 },
    { title: '[Mission] js test', sourceIssueNumber: 55 },
    { title: 'issue 54', sourceIssueNumber: 54 },
    { title: 'issue 45', sourceIssueNumber: 45 },
  ];
  assert.deepEqual(orderMissionFirst(tasks).map((x) => x.title), [
    '[Mission] secrets', '[Mission] errors', '[Mission] js test',
    'issue 41', 'issue 54', 'issue 45',
    'filler duplicate scanner', 'filler autofix',
  ]);
});

test('discovery and core review cannot burn the task budget', () => {
  const budget = 12 * 60_000;
  assert.equal(canStartDiscovery(60_000, budget), true);
  assert.equal(canStartDiscovery(180_000, budget), true);
  assert.equal(canStartDiscovery(181_000, budget), false);
  const base = {
    enabled: true, calls: 0, maxCalls: 4,
    hasProvider: true, canStart: true, unavailableBefore: false,
  };
  assert.equal(shouldRunCoreReview(base), true);
  // First unavailable result circuit-breaks the rest of the run.
  assert.equal(shouldRunCoreReview({ ...base, unavailableBefore: true }), false);
  assert.equal(shouldRunCoreReview({ ...base, calls: 4 }), false);
});
