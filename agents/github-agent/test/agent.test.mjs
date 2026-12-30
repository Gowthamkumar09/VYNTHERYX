import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidConventionalCommit, analyzeCommitMessages, validateBranchName, summarizeDirtyTree, runAgent } from '../src/agent.mjs';

test('validates conventional commit message format', () => {
  assert.equal(isValidConventionalCommit('fix(api): handle timeout (#12)'), true);
  assert.equal(isValidConventionalCommit('random update'), false);
});

test('commit quality over many messages uses an explicit deduction formula', () => {
  const res = analyzeCommitMessages([
    'feat(api): add export endpoint (#12)',
    'random update',
    'fix: bug.',
    'feat!: remove legacy login',
  ]);
  assert.equal(res.count, 4);
  assert.equal(res.conventionalRatio, 0.75);
  assert.deepEqual(res.typeCounts, { feat: 2, fix: 1 });
  assert.equal(res.breakingCount, 1);
  assert.ok(res.issues.some((i) => i.problem === 'not-conventional' && i.count === 1));
  assert.ok(res.averageScore < 100 && res.averageScore > 0);
  assert.equal(res.perMessage[0].score, 100);
  assert.deepEqual(res.perMessage[0].issueRefs, ['#12']);

  const empty = analyzeCommitMessages([]);
  assert.equal(empty.averageScore, null);
  assert.equal(empty.conventionalRatio, null);
});

test('branch naming: prefixed kebab-case valid, protected and unknown handled', () => {
  assert.equal(validateBranchName('feat/add-export-endpoint').valid, true);
  assert.deepEqual(validateBranchName('main'), { branch: 'main', valid: true, protected: true, problems: [] });
  assert.equal(validateBranchName('unknown').valid, null);
  const bad = validateBranchName('Feature/Add_Export');
  assert.equal(bad.valid, false);
  assert.ok(bad.problems.some((p) => p.includes('uppercase')));
  assert.equal(validateBranchName('random-branch').valid, false);
  assert.equal(validateBranchName('feat/has space').valid, false);
});

test('dirty tree summary parses git status --short', () => {
  const dirty = summarizeDirtyTree(' M src/a.mjs\nA  src/b.mjs\n?? notes.txt\n D README.md\nR  old.mjs -> src/new.mjs');
  assert.equal(dirty.total, 5);
  assert.equal(dirty.clean, false);
  assert.equal(dirty.untracked, 1);
  assert.equal(dirty.modified, 1);
  assert.equal(dirty.added, 1);
  assert.equal(dirty.deleted, 1);
  assert.equal(dirty.renamed, 1);
  assert.equal(dirty.staged, 2);
  assert.equal(dirty.byTopDirectory.src, 3);
  assert.equal(summarizeDirtyTree('').clean, true);
});

test('runAgent adds branch check, dirty summary and commit quality', async () => {
  const res = await runAgent({
    branchName: 'fix/timeout-handling',
    commitMessages: ['fix(api): handle timeout', 'wip'],
  });
  assert.equal(res.branchCheck.valid, true);
  assert.equal(typeof res.dirtyFiles, 'number');
  assert.equal(res.dirty.total, res.dirtyFiles);
  assert.equal(res.commitQuality.count, 2);
});
