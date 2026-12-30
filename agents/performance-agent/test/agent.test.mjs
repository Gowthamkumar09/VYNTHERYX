import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePerformance,
  computeTelemetryStats,
  runAgent,
} from '../src/agent.mjs';

test('computes deterministic latency percentiles', () => {
  const stats = computeTelemetryStats([10, 20, 30, 40, 100]);
  assert.equal(stats.count, 5);
  assert.equal(stats.p50, 30);
  assert.equal(stats.max, 100);
});

test('adds min, mean, population stddev and IQR outliers', () => {
  const stats = computeTelemetryStats([10, 20, 30, 40, 100]);
  assert.equal(stats.min, 10);
  assert.equal(stats.mean, 40);
  // sqrt(((30^2+20^2+10^2+0+60^2)/5)) = sqrt(1000)
  assert.equal(stats.stddev, 31.623);
  assert.deepEqual(stats.outliers, [100]);
  assert.equal(stats.outlierCount, 1);
  const flat = computeTelemetryStats([50, 50, 50, 50, 50]);
  assert.equal(flat.stddev, 0);
  assert.deepEqual(flat.outliers, []);
  const empty = computeTelemetryStats([]);
  assert.deepEqual(empty, {
    count: 0, p50: 0, p95: 0, p99: 0, max: 0,
    min: 0, mean: 0, stddev: 0, outliers: [], outlierCount: 0,
  });
});

test('refuses a verdict below the minimum sample count', async () => {
  const res = await runAgent({ latenciesMs: [10, 20], budgetMs: 1000 });
  assert.equal(res.status, 'completed');
  assert.equal(res.verdict, 'insufficient-data');
  assert.equal(res.sources[0].verdict, 'insufficient-data');
  assert.equal(res.sources[0].budgetCheck, null);
  assert.match(res.sources[0].reason, /only 2 sample\(s\); need at least 5/);
  // Telemetry is still reported; only the pass/fail verdict is refused.
  assert.equal(res.telemetry.count, 2);
  const empty = await runAgent({});
  assert.equal(empty.verdict, 'insufficient-data');
  assert.equal(empty.telemetry.count, 0);
});

test('minSamples is configurable per run', () => {
  const res = analyzePerformance({ latenciesMs: [10, 20, 30], minSamples: 3 });
  assert.equal(res.verdict, 'measured');
  assert.equal(res.minSamples, 3);
});

test('budget check: within and over a p95 budget', async () => {
  const within = await runAgent({
    latenciesMs: [10, 20, 30, 40, 50, 60],
    budgetMs: 100,
  });
  assert.equal(within.verdict, 'within-budget');
  assert.equal(within.sources[0].budgetCheck.withinBudget, true);
  assert.deepEqual(within.sources[0].budgetCheck.breaches, []);

  const over = await runAgent({
    latenciesMs: [10, 20, 30, 40, 500, 600],
    budgetMs: 100,
  });
  assert.equal(over.verdict, 'over-budget');
  assert.equal(over.sources[0].budgetCheck.withinBudget, false);
  assert.deepEqual(over.sources[0].budgetCheck.breaches, [
    { metric: 'p95', value: 600, budgetMs: 100 },
  ]);
});

test('no budget means measured, never an invented pass', async () => {
  const res = await runAgent({ latenciesMs: [10, 20, 30, 40, 50] });
  assert.equal(res.verdict, 'measured');
  assert.equal(res.sources[0].budgetCheck, null);
});

test('labelled sources are assessed separately, not pooled', async () => {
  const res = await runAgent({
    sources: [
      { label: 'patch-attempt durationMs', samples: [1000, 2000, 3000, 4000, 5000, 60000] },
      { label: 'agent sweep latencies', samples: [5, 10, 15] },
    ],
  });
  assert.equal(res.sources.length, 2);
  assert.equal(res.sources[0].label, 'patch-attempt durationMs');
  assert.equal(res.sources[0].telemetry.count, 6);
  assert.deepEqual(res.sources[0].telemetry.outliers, [60000]);
  assert.equal(res.sources[0].verdict, 'measured');
  assert.equal(res.sources[1].label, 'agent sweep latencies');
  // 3 sweep samples are below the minimum: that source refuses a verdict
  // even though the other source has plenty.
  assert.equal(res.sources[1].verdict, 'insufficient-data');
  // Thin source is reported per-source but must not poison the overall
  // verdict when another source measured fine (route-latency sources).
  assert.equal(res.verdict, 'measured');
  // No latenciesMs given: top-level telemetry aggregates the sources.
  assert.equal(res.telemetry.count, 9);
});

test('legacy latenciesMs sets top-level telemetry alongside sources', async () => {
  const res = await runAgent({
    latenciesMs: [10, 20, 30, 40, 50, 60],
    sources: [
      { label: 'patch-attempt durationMs', samples: [1000, 2000, 3000, 4000, 5000] },
      { label: 'agent sweep latencies', samples: [10, 20, 30, 40, 50, 60] },
    ],
  });
  assert.equal(res.telemetry.count, 6);
  assert.equal(res.telemetry.max, 60);
  assert.equal(res.sources.length, 2);
  assert.equal(res.verdict, 'measured');
});
