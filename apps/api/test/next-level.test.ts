import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  analyzeVisualQa, callPlugin, clearTracesForTest, dependencyUpgradePlan,
  draftDemoSocial, fineTuneDataset, listPlugins, nextLevelStatus,
  observabilityReport, recordTrace, runMultiRoundDebate, runSandboxed,
  sandboxPlan, triageIssue, visualQaPlan,
} from '../src/engine/next-level.js';

test('next-level status: 9 features, voice skipped, opt-outs work', () => {
  const s = nextLevelStatus({});
  assert.equal(s.length, 9);
  assert.ok(!s.some((f) => /voice/i.test(f.name)));
  assert.equal(nextLevelStatus({ VYNTHERYX_SANDBOX: '0' }).find((f) => f.id === 'sandbox')?.enabled, false);
});

test('multi-round debate bounded, security veto holds', async () => {
  const r = await runMultiRoundDebate({
    agents: ['security-agent', 'testing-agent', 'backend-agent'],
    maxRounds: 9,
    voter: async (agent) => ({ agent, verdict: agent === 'security-agent' ? 'reject' : 'proceed' }),
  });
  assert.ok(r.rounds.length <= 3 && r.callsUsed <= 15);
  assert.notEqual(r.final.decision, 'proceed');
});

test('sandbox plan allowlist + runner strips secrets', async () => {
  assert.equal(sandboxPlan('rm', ['-rf', '/']).allowed, false);
  assert.equal(sandboxPlan('node', ['-e', '1\nevil']).allowed, false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-next-level-'));
  const script = path.join(root, 'probe.mjs');
  fs.writeFileSync(script, 'console.log(Object.keys(process.env).filter(k=>k.includes("API_KEY")).length===0 ? "no-secret" : "leaked")');
  const r = await runSandboxed({ command: 'node', args: [script], cwd: root, repoRoot: root, timeoutMs: 5000 });
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(r.ok, true);
  assert.match(r.stdoutTail, /no-secret/);
});

test('visual QA plan + analysis', () => {
  assert.equal(visualQaPlan('https://example.com').viewports.length, 3);
  const bad = analyzeVisualQa([{ viewport: 'mobile', width: 390, height: 844, horizontalOverflow: true, smallestTapTargetPx: 30 }]);
  assert.equal(bad.passed, false);
  // Empty/desktop-only evidence can never pass (clipped mobile heading shipped that way).
  assert.equal(analyzeVisualQa([]).passed, false);
  assert.equal(analyzeVisualQa([{ viewport: 'desktop', width: 1440, height: 900 }]).passed, false);
  const complete = (viewport: string, width: number, height: number) => ({ viewport, width, height, horizontalOverflow: false, consoleErrors: 0, smallestTapTargetPx: 44, lowContrastTexts: 0, screenshotPath: `${viewport}.png` });
  assert.equal(analyzeVisualQa([complete('mobile', 390, 844), complete('desktop', 1440, 900)]).passed, true);
});

test('dependency plan risk + rollback contract', () => {
  const plan: any = dependencyUpgradePlan(JSON.stringify({ dependencies: { a: '^1.0.0', b: '2.0.0' } }), { a: '1.2.0', b: '3.0.0' });
  assert.equal(plan.upgrades.find((u: any) => u.name === 'b').risk, 'high');
  assert.ok(plan.steps.some((s: string) => /rollback/i.test(s)));
});

test('triage labels, priority, duplicate, approval gate', () => {
  const t = triageIssue({ title: 'Security token leak in auth', existing: [{ number: 7, title: 'Security token leak in auth' }] });
  assert.equal(t.priority, 'critical');
  assert.equal(t.assignedAgent, 'security-agent');
  assert.equal(t.requiresApprovalToPost, true);
  assert.ok(t.duplicates.length >= 1);
});

test('observability aggregates success/cost/quota', () => {
  clearTracesForTest();
  recordTrace({ ts: 1, kind: 'patch', agent: 'backend-agent', provider: 'groq', ok: true, costUsd: 0.01, quotaUsed: 2 });
  recordTrace({ ts: 2, kind: 'patch', agent: 'backend-agent', provider: 'groq', ok: false });
  const r = observabilityReport();
  assert.equal(r.totalEvents, 2);
  assert.equal(r.byAgent['backend-agent'].successRate, 0.5);
  assert.equal(r.byProvider.groq.quotaUsed, 2);
});

test('fine-tune gate honest: not trained below 200', () => {
  const ds = fineTuneDataset([{ outcome: 'verified', category: 'bug' } as any]);
  assert.equal(ds.readyToTrain, false);
  assert.match(ds.status, /not trained yet/);
});

test('MCP plugins scoped, unknown denied', async () => {
  assert.ok(listPlugins().length >= 3);
  assert.equal((await callPlugin('nope', {}, ['read'])).ok, false);
  assert.equal((await callPlugin('vyntheryx.triage', { title: 'bug crash' }, ['read'])).ok, false);
  assert.equal((await callPlugin('vyntheryx.triage', { title: 'bug crash' }, ['draft'])).ok, true);
});

test('demo/social drafts approval-gated, no posting', () => {
  const d = draftDemoSocial({ version: 'v1.1.0', commits: ['feat: debate'], liveUrl: 'https://vyntheryx.onrender.com' });
  assert.equal(d.requiresApprovalToPost, true);
  assert.ok(d.x.length <= 280);
  assert.equal(d.videoScript.length, 4);
});
