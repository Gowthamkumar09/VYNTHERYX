import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ALL_AGENT_SLUGS,
  buildAgentInputs,
  runAllAgents,
} from '../src/engine/all-agents.js';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..',
);

test('sweep covers exactly the 25 registered agents with real inputs', () => {
  assert.equal(ALL_AGENT_SLUGS.length, 25);
  const inputs = buildAgentInputs(rootDir, {});
  assert.deepEqual(Object.keys(inputs).sort(), [...ALL_AGENT_SLUGS].sort());
  for (const slug of ALL_AGENT_SLUGS) {
    assert.ok(inputs[slug].inputSource.length > 0, `${slug} input source`);
  }
  // No sample/fake defaults: empty context means empty real data.
  assert.deepEqual(inputs['performance-agent'].input.latenciesMs, []);
  assert.deepEqual(inputs['ai-ml-engineer'].input.values, []);
  assert.equal(inputs['product-strategist'].input.impact, 0);
  const depPkgs = inputs['dependency-management-agent'].input.pkgs as unknown[];
  assert.ok(depPkgs.length >= 4, 'root + workspace package.json files scanned');
});

test('debugging gets failureTraces as an array, performance gets labelled patch durations', () => {
  const traces = [
    'TypeError: x is not a function\n    at run (/app/src/run.mjs:12:4)',
    'Error: ENOENT: no such file or directory',
  ];
  const inputs = buildAgentInputs(rootDir, { failureTraces: traces });
  assert.deepEqual(inputs['debugging-agent'].input.failureTraces, traces);
  assert.equal(inputs['debugging-agent'].input.stackTrace, undefined);

  // reports/ml/patch-attempts.jsonl is committed in this repo, so its real
  // durationMs values must arrive as their own labelled source.
  const sources = inputs['performance-agent'].input.sources as Array<{
    label: string; samples: number[];
  }>;
  assert.ok(sources.length >= 1);
  assert.match(sources[0].label, /patch-attempt durationMs/);
  assert.ok(sources[0].samples.length > 0, 'real patch-attempt durations read');
  assert.ok(sources[0].samples.every((n) => Number.isFinite(n) && n >= 0));
  assert.match(inputs['performance-agent'].inputSource, /patch-attempt durationMs/);
});

test('every agent is actually invoked on real repo data', async () => {
  const results = await runAllAgents(rootDir, {
    candidateTitle: 'structured logging',
    commitMessages: ['fix: example'],
    metricValues: [10, 20, 30],
    openIssueCount: 3,
  });
  assert.equal(results.length, 25);
  assert.deepEqual(results.map((r) => r.slug), [...ALL_AGENT_SLUGS]);
  for (const r of results) {
    assert.ok(r.summary.length > 0, `${r.slug} produced output`);
    assert.ok(!r.summary.startsWith('error:'), `${r.slug}: ${r.summary}`);
  }
  const perf = results.find((r) => r.slug === 'performance-agent');
  // Top-level telemetry is the sweep latencies: one per agent run before
  // performance-agent in the sweep. No budget is configured, so the
  // verdict is an honest 'measured', not an invented pass.
  const sweepCount = ALL_AGENT_SLUGS.indexOf('performance-agent');
  assert.match(perf?.summary ?? '', new RegExp(`"count":${sweepCount}\\b`));
  assert.match(perf?.summary ?? '', /"verdict":"measured"/);
  assert.match(perf?.inputSource ?? '', /patch-attempt durationMs/);
});

test('sweep asks every agent to fix and counts verified proposals', async () => {
  const results = await runAllAgents(rootDir, {
    candidateTitle: 'VYNTHERYX',
    commitMessages: ['feat: example'],
    openIssueCount: 3,
  });
  // Every agent returns a fix outcome for sweep-shaped inputs now.
  for (const r of results) {
    assert.notEqual(r.fixApplied, undefined, `${r.slug} fix outcome`);
    assert.notEqual(r.fixRefused, undefined, `${r.slug} refusal outcome`);
  }
  const applied = results.reduce((a, r) => a + (r.fixApplied ?? 0), 0);
  const verified = results.filter((r) => r.fixVerified === true).length;
  assert.ok(applied > 0, 'real fix proposals generated');
  assert.ok(verified >= 10, `verified agents ${verified}`);
});
