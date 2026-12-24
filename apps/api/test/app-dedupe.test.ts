import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  collectLocalExistingApps,
  DuplicateAppError,
  findDuplicateApp,
  type ExistingAppRef,
} from '../src/engine/app-dedupe.js';

const existing: ExistingAppRef[] = [
  { slug: 'solo-sdk', source: 'GitHub repo' },
  { slug: 'solo-self-supervised-on-policy-rl', source: 'GitHub repo (archived)' },
  { slug: 'darc-edge-video-accelerator', source: 'applications/ folder' },
  { slug: 'expense-pulse-manager', source: 'README generated-repos table' },
];

test('exact duplicate is blocked', () => {
  const m = findDuplicateApp({ slug: 'solo-sdk' }, existing);
  assert.equal(m?.matched.slug, 'solo-sdk');
  assert.match(m!.reason, /exact/);
});

test('hyphen-variant duplicate is blocked (onpolicy vs on-policy)', () => {
  const m = findDuplicateApp(
    { slug: 'solo-self-supervised-onpolicy-rl' },
    existing,
  );
  assert.equal(m?.matched.slug, 'solo-self-supervised-on-policy-rl');
  assert.equal(m?.matched.source, 'GitHub repo (archived)');
});

test('numeric-suffix copy is blocked', () => {
  const m = findDuplicateApp({ slug: 'solo-sdk-2' }, existing);
  assert.equal(m?.matched.slug, 'solo-sdk');
});

test('token-overlap duplicate is blocked', () => {
  const m = findDuplicateApp(
    { slug: 'accelerating-video-world-models-edge-darc' },
    existing,
  );
  assert.equal(m?.matched.slug, 'darc-edge-video-accelerator');
});

test('genuinely new app is allowed', () => {
  assert.equal(
    findDuplicateApp({ slug: 'campus-attendance-tracker' }, existing),
    null,
  );
  // Shares only generic/weak tokens with existing apps: still allowed.
  assert.equal(findDuplicateApp({ slug: 'solo-expense-tracker' }, existing), null);
  assert.equal(findDuplicateApp({ slug: 'video-caption-generator' }, existing), null);
});

test('DuplicateAppError message is the daily-report duplicate-skipped line', () => {
  const m = findDuplicateApp(
    { slug: 'solo-self-supervised-onpolicy-rl' },
    existing,
  )!;
  const err = new DuplicateAppError('solo-self-supervised-onpolicy-rl', m);
  assert.match(err.message, /^duplicate-skipped:/);
  assert.match(err.message, /solo-self-supervised-on-policy-rl/);
});

test('collectLocalExistingApps reads applications/ folders and README table', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-dedupe-'));
  fs.mkdirSync(path.join(dir, 'applications', 'solo-sdk'), { recursive: true });
  const readme = path.join(dir, 'README.md');
  fs.writeFileSync(
    readme,
    [
      '<!-- VYNTHERYX:GENERATED-REPOS:START -->',
      '| Repository | What it does | Created |',
      '| --- | --- | --- |',
      '| [expense-pulse-manager](https://github.com/Gowthamkumar09/expense-pulse-manager) | Expenses | 2026-12-21 |',
      '<!-- VYNTHERYX:GENERATED-REPOS:END -->',
    ].join('\n'),
  );
  const refs = collectLocalExistingApps(path.join(dir, 'applications'), readme);
  assert.deepEqual(
    refs.map((r) => r.slug).sort(),
    ['expense-pulse-manager', 'solo-sdk'],
  );
});
