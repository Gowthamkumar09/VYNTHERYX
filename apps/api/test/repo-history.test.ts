import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  persistedObservability,
  persistedReportEvents,
  persistedReports,
  repoMemoryNodes,
} from '../src/engine/repo-history.js';

const REPORT_30 = `# VYNTHERYX Daily Engineering Report — 2026-12-30

## Run 2026-12-29T23:47:52.157Z · trigger \`cli\`

- **Trigger:** \`cli\`
- **Repositories Inspected:** 1
- **Issues Discovered:** 10 · **Issues Created:** 1
- **Tests Executed:** 5 (**Passed:** 4, **Failed:** 1)
- **Daily Commit Target:** 10 · **Created:** 2 · **Pushed:** 2 · **Verified on GitHub:** 2
## All 25 Agents (real-data sweep)
All 25 agents invoked on real repo data: 24/25 completed clean.
Fix proposals this sweep: 10 applied, 3 honestly refused, 5/25 agents verified. Proposals only.
- ✅ **backend-agent** (8ms, routes parsed): {"status":"completed"} | fix: 1 applied, 2 refused, verified=true
- ❌ **frontend-agent** (30ms, markup scan): {"status":"failed"} | fix: 0 applied, 1 refused, verified=false
`;

const REPORT_31 = `# VYNTHERYX Daily Engineering Report — 2026-12-31

## Run 2026-12-30T23:47:52.157Z · trigger \`schedule\`

- **Trigger:** \`schedule\`
- **Issues Discovered:** 8 · **Issues Created:** 0
- **Tests Executed:** 3 (**Passed:** 3, **Failed:** 0)
- **Daily Commit Target:** 10 · **Created:** 1 · **Pushed:** 1 · **Verified on GitHub:** 1
## All 25 Agents (real-data sweep)
All 25 agents invoked on real repo data: 25/25 completed clean.
Fix proposals this sweep: 71 applied, 84 honestly refused, 13/25 agents verified. Proposals only.
- ✅ **backend-agent** (10ms, routes parsed): {"status":"completed"} | fix: 2 applied, 0 refused, verified=true
- ✅ **frontend-agent** (20ms, markup scan): {"status":"completed"} | fix: 3 applied, 1 refused, verified=null
`;

function fixtureRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-repo-history-'));
  fs.mkdirSync(path.join(root, 'reports', 'daily'), { recursive: true });
  fs.mkdirSync(path.join(root, 'reports', 'memory'), { recursive: true });
  fs.mkdirSync(path.join(root, 'reports', 'ml'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'reports', 'daily', '2026-12-30.md'), REPORT_30);
  fs.writeFileSync(path.join(root, 'reports', 'daily', '2026-12-31.md'), REPORT_31);
  // Older duplicate copy of the same day must not double-count.
  fs.writeFileSync(
    path.join(root, 'reports', 'daily-engineering-2026-12-31.md'),
    REPORT_31,
  );
  fs.writeFileSync(
    path.join(root, 'reports', 'memory', 'failures.jsonl'),
    [
      JSON.stringify({ ts: '2026-12-30T00:00:00.000Z', task: 'Fix cache', stage: 'verify', lesson: 'Attempt failed at verify.' }),
      JSON.stringify({ ts: '2026-12-31T00:00:00.000Z', task: 'Fix cache', stage: 'verify', lesson: 'Newer duplicate lesson.' }),
      JSON.stringify({ ts: '2026-12-31T01:00:00.000Z', task: 'Add logging', stage: 'guardrail', lesson: 'Guardrail rejected docs-only patch.' }),
      'not json',
    ].join('\n') + '\n',
  );
  fs.writeFileSync(
    path.join(root, 'reports', 'ml', 'patch-attempts.jsonl'),
    [
      JSON.stringify({ providerId: 'env_groq', guardrailOk: true, judgeVerdict: 'pass' }),
      JSON.stringify({ providerId: 'env_groq', guardrailOk: false, judgeVerdict: null }),
      JSON.stringify({ providerId: 'env_gemini', guardrailOk: false, judgeVerdict: 'reject' }),
    ].join('\n') + '\n',
  );
  fs.writeFileSync(
    path.join(root, 'docs', 'ARCHITECTURE.md'),
    '# Architecture\n\nHow the 25 agents fit together.\n',
  );
  fs.writeFileSync(path.join(root, 'README.md'), '# VYNTHERYX\n');
  return root;
}

describe('repo-backed rehydration (History / Observability / Memory)', () => {
  it('rehydrates execution history reports from committed daily reports', () => {
    const root = fixtureRoot();
    const reports = persistedReports(root, 'ws-1');
    assert.equal(reports.length, 2);
    assert.equal(reports[0].id, 'repo-report-2026-12-31');
    assert.equal(reports[0].filePath, 'reports/daily/2026-12-31.md');
    assert.equal(reports[0].metrics.persisted, true);
    assert.equal(reports[0].metrics.source, 'repo:reports/daily/2026-12-31.md');
    assert.equal(reports[0].metrics.sweepClean, '25/25');
    assert.equal(reports[0].metrics.testsPassed, 3);
    assert.equal(reports[0].metrics.commitsVerified, 1);
    assert.equal(reports[0].createdAt, '2026-12-30T23:47:52.157Z');
    assert.match(reports[0].markdown, /Daily Engineering Report/);

    const events = persistedReportEvents(root, 'ws-1');
    assert.equal(events.length, 2);
    assert.equal(events[0].eventType, 'daily_report.persisted');
    assert.equal(events[0].payload.persisted, true);
  });

  it('persisted observability aggregates real sweep/agent/ML/failure stats', () => {
    const root = fixtureRoot();
    const obs = persistedObservability(root);
    assert.equal(obs.reports.days, 2);
    assert.equal(obs.reports.latestDate, '2026-12-31');
    assert.equal(obs.reports.testsPassed, 7);
    assert.equal(obs.reports.commitsVerified, 3);
    assert.equal(obs.sweep.reportDaysWithSweep, 2);
    assert.equal(obs.sweep.latestClean, '25/25');
    assert.equal(obs.sweep.latestFixApplied, 71);
    const backend = obs.sweep.agents.find((a) => a.slug === 'backend-agent');
    assert.ok(backend);
    assert.equal(backend.runs, 2);
    assert.equal(backend.cleanRuns, 2);
    assert.equal(backend.avgLatencyMs, 9);
    assert.equal(backend.totalFixApplied, 3);
    assert.equal(backend.verifiedRuns, 2);
    assert.equal(backend.lastOk, true);
    const frontend = obs.sweep.agents.find((a) => a.slug === 'frontend-agent');
    assert.ok(frontend);
    assert.equal(frontend.cleanRate, 0.5);
    assert.equal(frontend.lastOk, true);
    assert.equal(obs.ml.attempts, 3);
    assert.equal(obs.ml.byGuardrailOk.true, 1);
    assert.equal(obs.ml.byJudgeVerdict.pass, 1);
    assert.equal(obs.failures.count, 3);
    assert.equal(obs.failures.byStage.verify, 2);
  });

  it('memory vault seed comes from failure lessons, reports and docs, labelled', () => {
    const root = fixtureRoot();
    const nodes = repoMemoryNodes(root, 'ws-1');
    assert.ok(nodes.length >= 4);
    assert.ok(nodes.every((n) => n.persisted && n.source.startsWith('repo:')));
    const failures = nodes.filter((n) => n.tags.includes('failure-memory'));
    // Duplicate task+stage deduped, newest lesson kept.
    assert.equal(failures.length, 2);
    assert.ok(failures.some((n) => n.content === 'Newer duplicate lesson.'));
    assert.ok(nodes.some((n) => n.title === 'Daily engineering report 2026-12-31'));
    assert.ok(nodes.some((n) => n.source === 'repo:docs/ARCHITECTURE.md'));
  });

  it('missing repo history is an honest empty state, never invented data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-repo-empty-'));
    assert.deepEqual(persistedReports(root, 'ws-1'), []);
    assert.deepEqual(persistedReportEvents(root, 'ws-1'), []);
    assert.deepEqual(repoMemoryNodes(root, 'ws-1'), []);
    const obs = persistedObservability(root);
    assert.equal(obs.reports.days, 0);
    assert.equal(obs.sweep.latestClean, null);
    assert.deepEqual(obs.sweep.agents, []);
    assert.equal(obs.ml.attempts, 0);
    assert.equal(obs.failures.count, 0);
  });
});
