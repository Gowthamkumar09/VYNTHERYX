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

import { tokenOverlap } from '../src/agent.mjs';

test('containment catches a short title inside a longer candidate', () => {
  const overlap = tokenOverlap(
    'sqlite wal monitor for edge nodes with alerts dashboard',
    'sqlite wal monitor',
  );
  assert.equal(overlap.containment, 1);
  assert.ok(overlap.jaccard < 0.65);
  const res = evaluateOpportunityNovelty(
    'sqlite wal monitor for edge nodes with alerts dashboard',
    ['sqlite wal monitor', 'expense tracker app'],
  );
  assert.equal(res.verdict, 'duplicate');
  assert.equal(res.duplicate, true);
  assert.deepEqual(res.sharedTokens, ['monitor', 'sqlite', 'wal']);
  assert.equal(res.matches.length, 2);
});

test('verdict thresholds: related, novel, insufficient input', () => {
  const related = evaluateOpportunityNovelty(
    'react accessibility scanner dashboard',
    ['react performance profiler dashboard'],
  );
  assert.equal(related.verdict, 'related');
  assert.equal(related.duplicate, false);
  const novel = evaluateOpportunityNovelty('underwater basket weaving coach', ['expense tracker']);
  assert.equal(novel.verdict, 'novel');
  assert.equal(novel.uniquenessScore, 100);
  assert.equal(evaluateOpportunityNovelty('', ['anything']).verdict, 'insufficient-input');
  assert.equal(evaluateOpportunityNovelty('brand new idea', []).verdict, 'novel');
});
