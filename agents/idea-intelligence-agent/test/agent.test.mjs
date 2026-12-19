import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOpportunityNovelty, runAgent } from '../src/agent.mjs';

test('detects semantic overlap against existing portfolio titles', async () => {
  const dup = evaluateOpportunityNovelty('Automated CI accessibility scanner for React UI', ['Automated accessibility CI scanner for React']);
  assert.equal(dup.duplicate, true);
  const fresh = await runAgent({ problem: 'SQLite WAL checkpoint monitor for edge nodes', existingTitles: ['Expense tracker'] });
  assert.equal(fresh.duplicate, false);
  assert.ok(fresh.uniquenessScore > 70);
});
