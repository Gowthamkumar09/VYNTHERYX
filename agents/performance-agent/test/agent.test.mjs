import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTelemetryStats } from '../src/agent.mjs';

test('computes deterministic latency percentiles', () => {
  const stats = computeTelemetryStats([10, 20, 30, 40, 100]);
  assert.equal(stats.count, 5);
  assert.equal(stats.p50, 30);
  assert.equal(stats.max, 100);
});
