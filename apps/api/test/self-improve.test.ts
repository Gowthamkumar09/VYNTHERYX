import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fallbackSelfProposals,
  gateSelfProposals,
  selfFeatureSlots,
  type SelfProposal,
} from '../src/engine/self-improve.js';

const repo = 'Gowthamkumar09/VYNTHERYX';
const good = (partial: Partial<SelfProposal> = {}): SelfProposal => ({
  repoFullName: repo,
  title: 'Add self-improvement queue visibility to the dashboard API',
  category: 'feature',
  priority: 'medium',
  assignedAgent: 'Backend Agent',
  problem:
    'Operators cannot see which self-feature proposals were gated, queued, or skipped without reading raw daily report files every morning.',
  expectedBehavior:
    'A read-only status section lists reserved slots, queued proposal titles with quality scores, and skip reasons for the latest run.',
  acceptanceCriteria: [
    'Status section appears in the overview response with reserved slot count.',
    'Tests cover queued and skipped proposal reporting without changing auth.',
  ],
  targetFiles: ['apps/api/src/routes/ecosystem.ts', 'apps/api/test/self-improve.test.ts'],
  ...partial,
});
const exists = () => true;
const gate = (list: SelfProposal[], existing: string[] = [], maxKept = 2) =>
  gateSelfProposals(list, {
    mainRepoFullName: repo,
    existingTitles: existing,
    fileExists: exists,
    maxKept,
  });

test('reserves self-feature slots without starving issue work', () => {
  assert.equal(selfFeatureSlots(10), 2);
  assert.equal(selfFeatureSlots(4), 1);
  assert.equal(selfFeatureSlots(1), 0);
});

test('keeps a concrete gated proposal and caps critical priority', () => {
  const { kept, skipped } = gate([good({ priority: 'critical' })]);
  assert.equal(skipped.length, 0);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].priority, 'high');
  assert.ok(kept[0].selfScore >= 60);
});

test('rejects workflow, secret, missing-file and vague proposals', () => {
  const { kept, skipped } = gate([
    good({ title: 'Edit the daily workflow schedule automatically now', targetFiles: ['.github/workflows/daily.yml'] }),
    good({ title: 'Rotate provider secret values from the dashboard', targetFiles: ['apps/api/src/config.ts'] }),
    good({ title: 'Build a brand new module that does not exist yet', targetFiles: ['apps/api/src/nope.ts'] }),
    good({ title: 'Improve things', problem: 'bad', expectedBehavior: 'better', acceptanceCriteria: ['works'] }),
  ]);
  // missing-file case uses fileExists=()=>true here, so it is kept; others rejected
  assert.equal(kept.length, 1);
  assert.equal(skipped.length, 3);
});

test('rejects missing target files when they do not exist', () => {
  const { kept, skipped } = gateSelfProposals(
    [good({ targetFiles: ['apps/api/src/does-not-exist.ts'] })],
    { mainRepoFullName: repo, existingTitles: [], fileExists: () => false, maxKept: 2 },
  );
  assert.equal(kept.length, 0);
  assert.match(skipped[0].reason, /does not exist/);
});

test('dedupes against open work and enforces the daily cap', () => {
  const dup = gate([good()], ['Add self-improvement queue visibility to dashboard API']);
  assert.equal(dup.kept.length, 0);
  const many = gate(
    [
      good(),
      good({ title: 'Add bounded retry metrics to the model gateway status' }),
      good({ title: 'Add per-agent eval trend summary to daily reports' }),
    ],
    [],
    2,
  );
  assert.equal(many.kept.length, 2);
  assert.ok(many.skipped.some((s) => /cap/.test(s.reason)));
});

test('fallback backlog passes its own quality gate', () => {
  const { kept } = gate(fallbackSelfProposals(repo), [], 3);
  assert.equal(kept.length, 3);
});
