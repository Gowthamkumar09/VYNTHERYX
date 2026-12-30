import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCOUT_INTERVAL_MS,
  SWEEP_INTERVAL_MS,
  shouldRun,
} from '../src/engine/always-on.js';

test('always-on intervals stay inside free quotas', () => {
  assert.equal(SCOUT_INTERVAL_MS, 30 * 60_000);
  assert.equal(SWEEP_INTERVAL_MS, 6 * 60 * 60_000);
  assert.equal(shouldRun(0, Date.now(), SCOUT_INTERVAL_MS), true);
  assert.equal(shouldRun(Date.now(), Date.now(), SCOUT_INTERVAL_MS), false);
  assert.equal(
    shouldRun(Date.now() - SCOUT_INTERVAL_MS, Date.now(), SCOUT_INTERVAL_MS),
    true,
  );
});
