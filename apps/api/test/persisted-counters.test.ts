import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  parseDailyReport,
  persistedStats,
} from '../src/engine/persisted-stats.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-persisted-'));

const DAY_ONE = `# VYNTHERYX Daily Engineering Report — 2026-12-30

## Run 2026-12-30T01:00:00.000Z · trigger \`cli\`

- **Issues Discovered:** 10 · **Issues Created:** 1
- **Tests Executed:** 3 (**Passed:** 2, **Failed:** 1)
- **Daily Commit Target:** 10 · **Created:** 1 · **Pushed:** 1 · **Verified on GitHub:** 1

## All 25 Agents (real-data sweep)
All 25 agents invoked on real repo data: 24/25 completed clean.
- ✅ **backend-agent** (8ms, routes): {} | fix: 1 applied, 0 refused, verified=true
- ⚠️ **testing-agent** (195ms, tests): {} | fix: 0 applied, 0 refused, verified=false

## Run 2026-12-30T07:00:00.000Z · trigger \`cli\`

- **Issues Discovered:** 5 · **Issues Created:** 0
- **Tests Executed:** 1 (**Passed:** 1, **Failed:** 0)
- **Daily Commit Target:** 10 · **Created:** 0 · **Pushed:** 0 · **Verified on GitHub:** 0
`;

const DAY_TWO = `# VYNTHERYX Daily Engineering Report — 2026-12-31

## Run 2026-12-31T01:00:00.000Z · trigger \`cli\`

- **Issues Discovered:** 10 · **Issues Created:** 0
- **Tests Executed:** 0 (**Passed:** 0, **Failed:** 0)
- **Daily Commit Target:** 10 · **Created:** 2 · **Pushed:** 2 · **Verified on GitHub:** 2

## All 25 Agents (real-data sweep)
All 25 agents invoked on real repo data: 25/25 completed clean.
- ✅ **backend-agent** (12ms, routes): {} | fix: 1 applied, 0 refused, verified=true
- ✅ **testing-agent** (100ms, tests): {} | fix: 1 applied, 0 refused, verified=true
`;

function seedRoot(): string {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'reports', 'daily'), { recursive: true });
  fs.mkdirSync(path.join(root, 'agents', 'backend-agent'), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(root, 'agents', 'backend-agent', 'manifest.json'),
    JSON.stringify({ slug: 'backend-agent', name: 'Backend Developer Agent' }),
  );
  fs.writeFileSync(path.join(root, 'reports', 'daily', '2026-12-30.md'), DAY_ONE);
  fs.writeFileSync(path.join(root, 'reports', 'daily', '2026-12-31.md'), DAY_TWO);
  return root;
}

describe('persisted counters (slice D)', () => {
  it('parses per-day totals across appended run sections', () => {
    const r = parseDailyReport('2026-12-30', DAY_ONE);
    assert.equal(r.runs, 2);
    assert.equal(r.issuesDiscovered, 15);
    assert.equal(r.testsPassed, 3);
    assert.equal(r.testsFailed, 1);
    assert.equal(r.commitsVerified, 1);
    // Latest run section wins for the tracker card.
    assert.equal(r.latestCommitsVerified, 0);
    assert.equal(r.targetCommits, 10);
    assert.equal(r.sweepClean, 24);
    assert.equal(r.sweepTotal, 25);
    assert.equal(r.path, 'reports/daily/2026-12-30.md');
  });

  it('per-agent sweep ok/fail comes from committed sweep lines', () => {
    const s = persistedStats(seedRoot());
    const backend = s.agentSweep.find((a) => a.slug === 'backend-agent');
    const testing = s.agentSweep.find((a) => a.slug === 'testing-agent');
    assert.ok(backend && testing);
    assert.equal(backend.name, 'Backend Developer Agent');
    assert.equal(backend.ok, 2);
    assert.equal(backend.fail, 0);
    assert.equal(backend.avgLatencyMs, 10);
    assert.equal(testing.ok, 1);
    assert.equal(testing.fail, 1);
    assert.equal(testing.lastDate, '2026-12-31');
    assert.equal(s.sweepRuns, 2);
    assert.match(s.sweepSource, /reports\/daily/);
    assert.equal(s.dailyReports[0].date, '2026-12-31');
    assert.equal(s.totalIssuesDiscovered, 25);
    assert.equal(s.totalCommitsVerified, 3);
  });

  it('sweep-history rows older than the latest report do not double-count', () => {
    const root = seedRoot();
    // Same sweep as the 2026-12-31 report, plus one genuinely newer run.
    const rows = [
      {
        at: '2026-12-31T01:00:00.000Z',
        clean: '25/25',
        agents: [{ slug: 'backend-agent', ok: true, latencyMs: 12, fixApplied: 1, fixRefused: 0, fixVerified: true }],
      },
      {
        at: '2027-01-01T01:00:00.000Z',
        clean: '0/1',
        agents: [{ slug: 'backend-agent', ok: false, latencyMs: 20, fixApplied: 0, fixRefused: 0, fixVerified: false }],
      },
    ];
    fs.writeFileSync(
      path.join(root, 'reports', 'agent-sweep-history.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    );
    const s = persistedStats(root);
    const backend = s.agentSweep.find((a) => a.slug === 'backend-agent');
    assert.ok(backend);
    assert.equal(backend.ok, 2); // not 3: the 12-31 row duplicates the report
    assert.equal(backend.fail, 1); // the newer 01-01 row counts
    assert.equal(s.sweepRuns, 3);
  });

  it('absent history stays absent, never invented', () => {
    const s = persistedStats(tmp());
    assert.equal(s.dailyReportDays, 0);
    assert.deepEqual(s.dailyReports, []);
    assert.deepEqual(s.agentSweep, []);
    assert.equal(s.latestDailyReport, null);
    assert.match(s.sweepSource, /No committed sweep/);
  });
});
