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
