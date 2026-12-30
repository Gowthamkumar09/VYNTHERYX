import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextSemver, parseConventionalCommit, draftChangelog, runAgent } from '../src/agent.mjs';

test('computes deterministic SemVer bump from commit history', () => {
  assert.equal(computeNextSemver('1.2.3', ['fix: bug']).nextVersion, '1.2.4');
  assert.equal(computeNextSemver('1.2.3', ['feat: module', 'fix: bug']).nextVersion, '1.3.0');
  assert.equal(computeNextSemver('1.2.3', ['feat!: breaking api']).nextVersion, '2.0.0');
});

test('parses scope, breaking bang and BREAKING CHANGE footer', () => {
  const scoped = parseConventionalCommit('feat(api)!: drop v1 endpoints');
  assert.deepEqual(
    { type: scoped.type, scope: scoped.scope, breaking: scoped.breaking, conventional: scoped.conventional },
    { type: 'feat', scope: 'api', breaking: true, conventional: true },
  );
  const footer = parseConventionalCommit('fix: rename config key\n\nBREAKING CHANGE: CONFIG_PATH is now required');
  assert.equal(footer.breaking, true);
  assert.equal(footer.breakingNote, 'CONFIG_PATH is now required');
  assert.equal(computeNextSemver('1.2.3', ['fix: rename config key\n\nBREAKING CHANGE: CONFIG_PATH is now required']).bump, 'major');

  const plain = parseConventionalCommit('random update');
  assert.equal(plain.conventional, false);
  assert.equal(plain.type, null);
});

test('changelog draft groups commits and invents nothing for empty history', () => {
  const draft = draftChangelog([
    { message: 'feat(api): add export endpoint', sha: 'abcdef123456' },
    'fix: stop double-charging on retry',
    'feat!: remove legacy login',
    'random update',
  ], { version: '2.0.0' });
  assert.ok(draft.markdown.startsWith('## 2.0.0'));
  assert.ok(draft.markdown.includes('### Breaking changes'));
  assert.ok(draft.markdown.includes('- **api:** add export endpoint (abcdef1)'));
  assert.ok(draft.markdown.includes('### Fixed'));
  assert.ok(draft.markdown.includes('### Other'));
  assert.equal(draft.breakingChanges.length, 1);

  const empty = draftChangelog([]);
  assert.equal(empty.commitCount, 0);
  assert.ok(empty.markdown.includes('No commits supplied'));
});

test('runAgent returns semver plus changelog from the same commits', async () => {
  const res = await runAgent({ currentVersion: '1.2.3', commits: ['feat: module', 'docs: readme'] });
  assert.equal(res.nextVersion, '1.3.0');
  assert.deepEqual(res.commitCounts, { feat: 1, docs: 1 });
  assert.ok(res.changelog.markdown.includes('## 1.3.0'));
});
