import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TOP12, buildHandoff, consolidateMemory, continuousImprovement, dashboardSnapshot,
  devopsDecision, independentQaGate, planOrchestration, projectAccessGuard,
  projectNamespaceKey, routeModel, sandboxPolicy, securityEngineerReport,
  selfCorrectionDecision,
} from '../src/engine/top12.js';

test('top12: orchestrator assigns by capability with dependencies', () => {
  const plan = planOrchestration('build secure api', [
    { slug: 'research-agent', skills: ['research'] },
    { slug: 'software-architect', skills: ['architecture'] },
    { slug: 'backend-agent', skills: ['backend', 'code'] },
    { slug: 'security-agent', skills: ['security', 'testing'] },
    { slug: 'devops-agent', skills: ['devops', 'deployment'] },
  ]);
  assert.equal(TOP12.length, 12);
  assert.equal(plan.tasks.length, 5);
  assert.equal(plan.tasks[3].assignedAgent, 'security-agent');
  assert.deepEqual(plan.tasks[4].dependsOn, ['qa']);
  assert.equal(plan.unassigned.length, 0);
});

test('top12: sandbox honest isolation + self-correction bounds', () => {
  const s = sandboxPolicy('node', ['-e', '1']);
  assert.equal(s.isolation, 'node-permission+loopback-guard');
  assert.match(String(s.networkBlocked), /loopback-only/);
  assert.match(s.honestLimit, /no container/);
  assert.equal(selfCorrectionDecision([{ error: 'TypeError x 1', patchChanged: true }]).action, 'retry');
  assert.equal(selfCorrectionDecision([
    { error: 'TypeError x 1', patchChanged: true },
    { error: 'TypeError x 2', patchChanged: true },
  ]).action, 'stop');
  assert.equal(selfCorrectionDecision([
    { error: 'a', patchChanged: true }, { error: 'b', patchChanged: true }, { error: 'c', patchChanged: true },
  ]).action, 'stop');
});

test('top12: independent QA rejects missing evidence, approves complete', () => {
  const bad = independentQaGate({ diffLines: 10, testsPassed: true, typecheckPassed: true, buildArtifactHash: null, securityCritical: 0, docsUpdated: true });
  assert.equal(bad.verdict, 'reject');
  assert.ok(bad.failed.includes('artifact'));
  const good = independentQaGate({ diffLines: 10, testsPassed: true, typecheckPassed: true, buildArtifactHash: 'a'.repeat(64), securityCritical: 0, docsUpdated: true, isVisual: true, screenshotApproved: true });
  assert.equal(good.verdict, 'approve');
});

test('top12: memory consolidation + handoff evidence', () => {
  const m = consolidateMemory([
    { key: 'db', value: 'sqlite', at: '2026-12-01T00:00:00Z', source: 'report' },
    { key: 'db', value: 'postgres', at: '2026-12-30T00:00:00Z', source: 'report' },
  ], Date.parse('2026-12-31T00:00:00Z'));
  assert.equal(m.kept[0].value, 'postgres');
  assert.deepEqual(m.contradictions, ['db']);
  assert.equal(buildHandoff({ from: 'a', to: 'b', taskKey: 'qa', summary: 'short', evidence: [] }).ok, false);
  assert.equal(buildHandoff({ from: 'a', to: 'b', taskKey: 'qa', summary: 'verified slice ready', evidence: ['CI green'] }).ok, true);
});

test('top12: devops/dashboard/router decisions', () => {
  assert.equal(devopsDecision({ healthOk: true, ciGreen: true, sweepClean: '25/25' }).action, 'promote');
  assert.equal(devopsDecision({ healthOk: false, ciGreen: false, sweepClean: '20/25', previousHealthyCommit: 'abc' }).action, 'rollback');
  assert.equal(dashboardSnapshot({ missionsQueued: 1, missionsDone: 2, sweepClean: '25/25', scoutIssues: 16, heartbeatAt: null, lastError: null }).stale, true);
  const r = routeModel([
    { id: 'free-fast', quality: 70, speed: 90, costUsdPer1k: 0, available: true, free: true },
    { id: 'paid-best', quality: 95, speed: 60, costUsdPer1k: 0.01, available: true, free: false },
    { id: 'down', quality: 99, speed: 99, costUsdPer1k: 0, available: false, free: true },
  ], { complexity: 'high' });
  assert.ok(!r.fallbackOrder.includes('down'));
  assert.equal(r.fallbackOrder.length, 2);
  assert.equal(routeModel([], { complexity: 'low' }).primary, null);
});

test('top12: security report, project isolation, improvement analytics', () => {
  const sec = securityEngineerReport([{ relativePath: 'package.json', content: JSON.stringify({ dependencies: { x: 'latest' } }) } as any]);
  assert.equal(sec.verdict, 'revise');
  assert.equal(projectNamespaceKey('Proj A', 'Memory', 'Node 1'), 'proj-a:memory:node-1');
  assert.equal(projectAccessGuard({ actorProjectId: 'a', resourceProjectId: 'b', action: 'write' }).ok, false);
  const rows = [1, 2, 3].map((i) => ({ at: `2026-12-3${i}T00:00:00Z`, clean: '24/25', agents: [{ slug: 'java-engineer', ok: false, latencyMs: 10, fixApplied: 0, fixRefused: 1, fixVerified: null }] }));
  const imp = continuousImprovement(rows as any, [{ outcome: 'verified' }, { outcome: 'failed' }]);
  assert.equal(imp.patchVerifiedRate, 0.5);
  assert.ok(imp.repeatedWeakAgents.includes('java-engineer'));
  assert.equal(continuousImprovement([], []).patchVerifiedRate, null);
});
