import test from 'node:test';
import assert from 'node:assert/strict';
import { auditExperimentConfig, computeFeatureSummary } from '../src/agent.mjs';

test('catches train/test leakage and computes feature statistics', () => {
  const leaky = auditExperimentConfig({ normalizedBeforeSplit: true });
  assert.equal(leaky.valid, false);
  const stats = computeFeatureSummary([2, 4, 4, 4, 5, 5, 7, 9]);
  assert.equal(stats.mean, 5);
  assert.equal(stats.stddev, 2);
});

import { createBoundedCache, loadModel } from '../src/agent.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('cache is bounded with TTL eviction', () => {
  const c = createBoundedCache({ maxEntries: 2, ttlMs: 1000 });
  c.set('a', 1, 0); c.set('b', 2, 0); c.set('c', 3, 0);
  assert.equal(c.size, 2);
  assert.equal(c.get('a', 0), undefined);
  assert.equal(c.get('c', 2000), undefined); // expired
});

test('loadModel rejects arbitrary paths and never returns contents', async () => {
  await assert.rejects(() => loadModel('/etc/passwd'), /allowed model directory/);
  await assert.rejects(() => loadModel('../../.env'), /allowed model directory/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-model-'));
  fs.writeFileSync(path.join(dir, 'm.bin'), 'weights');
  const meta = await loadModel('m.bin', { allowedDir: dir });
  assert.equal(meta.name, 'm.bin');
  assert.equal(meta.bytes, 7);
  assert.equal('content' in meta, false);
  assert.ok(meta.sha256);
});

import { compareDistributions, detectSplitLeakage } from '../src/agent.mjs';

test('distribution stats: median, quartiles, outliers, non-finite', () => {
  const s = computeFeatureSummary([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100, NaN]);
  assert.equal(s.count, 11);
  assert.equal(s.nonFiniteCount, 1);
  assert.equal(s.median, 6);
  assert.equal(s.q1, 3.5);
  assert.equal(s.q3, 8.5);
  assert.deepEqual(s.outliers, [100]);
  assert.ok(s.skewness > 0);
  assert.equal(computeFeatureSummary([]).median, null);
});

test('drift verdicts and split leakage hints', () => {
  const ref = Array.from({ length: 200 }, (_, i) => (i % 20) + (i % 3) * 0.1);
  assert.equal(compareDistributions(ref, [...ref]).verdict, 'stable');
  const shifted = compareDistributions(ref, ref.map((v) => v + 15));
  assert.equal(shifted.verdict, 'significant-drift');
  assert.ok(shifted.psi >= 0.25);
  assert.ok(shifted.meanShiftStd > 1);
  assert.equal(compareDistributions([1, 2], [1, 2]).verdict, 'insufficient-data');

  const leak = detectSplitLeakage([1, 2, 3], [3, 4]);
  assert.equal(leak.leakage, true);
  assert.deepEqual(leak.overlapSample, [3]);
  const cfg = auditExperimentConfig({
    seed: 42, target: 'churn', featureNames: ['age', 'churn'],
    trainTestOverlap: 5, testSetUsedForTuning: true,
  });
  assert.equal(cfg.valid, false);
  assert.equal(cfg.risks.length, 3);
});
