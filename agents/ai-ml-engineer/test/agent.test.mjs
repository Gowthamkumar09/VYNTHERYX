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
