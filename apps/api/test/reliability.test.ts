import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runBackupDrill } from '../src/db/backup.js';
import { ALL_AGENT_SLUGS } from '../src/engine/all-agents.js';
import {
  AGENT_PERMISSION_MATRIX,
  ReliabilityStore,
  agentCan,
  assessGenerationCompleteness,
  authorizeAgentAction,
  independentSecurityReview,
  resetStaleRunning,
  verifyRestoredBackup,
} from '../src/engine/reliability.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('reliability: checkpoint save/load/resume, corrupted checkpoint rejected', () => {
  const store = new ReliabilityStore();
  try {
    assert.deepEqual(store.resumePlan('run-1', ['a', 'b', 'c']).remaining, ['a', 'b', 'c']);
    store.saveCheckpoint('run-1', 'a', { count: 1 });
    const loaded = store.loadCheckpoint('run-1');
    assert.equal(loaded.corrupted, false);
    assert.deepEqual(loaded.checkpoint?.state, { count: 1 });
    const plan = store.resumePlan('run-1', ['a', 'b', 'c']);
    assert.deepEqual(plan.completed, ['a']);
    assert.deepEqual(plan.remaining, ['b', 'c']);
    // Tamper with the stored state: checksum must catch it, not trust it.
    store.db.prepare("UPDATE reliability_checkpoints SET state_json='{\"count\":999}' WHERE run_id='run-1'").run();
    assert.equal(store.loadCheckpoint('run-1').corrupted, true);
    const restart = store.resumePlan('run-1', ['a', 'b', 'c']);
    assert.deepEqual(restart.remaining, ['a', 'b', 'c']);
    assert.match(restart.warning ?? '', /checksum/);
  } finally {
    store.close();
  }
});

test('reliability: idempotency dedupes, conflicts on new payload, retries after failure', () => {
  const store = new ReliabilityStore();
  try {
    assert.deepEqual(store.claimIdempotency('k1', { slug: 'app' }), { claimed: true, attempts: 1 });
    const dup = store.claimIdempotency('k1', { slug: 'app' });
    assert.equal(dup.claimed, false);
    assert.ok('deduped' in dup && dup.deduped);
    const conflict = store.claimIdempotency('k1', { slug: 'other' });
    assert.equal(conflict.claimed, false);
    assert.ok('conflict' in conflict && conflict.conflict);
    store.completeIdempotency('k1', { repo: 'app' });
    const done = store.claimIdempotency('k1', { slug: 'app' });
    assert.ok('deduped' in done && done.status === 'completed');
    assert.deepEqual('result' in done ? done.result : null, { repo: 'app' });

    store.claimIdempotency('k2', { slug: 'x' });
    store.failIdempotency('k2');
    assert.deepEqual(store.claimIdempotency('k2', { slug: 'x' }), { claimed: true, attempts: 2 });
  } finally {
    store.close();
  }
});

test('reliability: lease blocks rivals, expired lease reclaimed with fencing', () => {
  let now = 1_000_000;
  const store = new ReliabilityStore(':memory:', { now: () => now });
  try {
    const first = store.acquireLease('daily', 'host-a', 60_000);
    assert.equal(first?.fencingToken, 1);
    assert.equal(store.acquireLease('daily', 'host-b', 60_000), null);
    // Same owner renews without a new token.
    assert.equal(store.acquireLease('daily', 'host-a', 60_000)?.fencingToken, 1);
    now += 61_000; // lease expires: rival reclaims, token bumps
    const reclaimed = store.acquireLease('daily', 'host-b', 60_000);
    assert.equal(reclaimed?.reclaimed, true);
    assert.equal(reclaimed?.fencingToken, 2);
    // Zombie owner can neither release nor pass the currency check.
    assert.equal(store.releaseLease('daily', 'host-a', 1), false);
    assert.equal(store.leaseIsCurrent('daily', 'host-a', 1), false);
    assert.equal(store.leaseIsCurrent('daily', 'host-b', 2), true);
    assert.equal(store.releaseLease('daily', 'host-b', 2), true);
    assert.equal(store.acquireLease('daily', 'host-c', 60_000)?.fencingToken, 1);
  } finally {
    store.close();
  }
});

test('reliability: permission matrix covers all 25 agents, deny-by-default', () => {
  assert.deepEqual(Object.keys(AGENT_PERMISSION_MATRIX).sort(), [...ALL_AGENT_SLUGS].sort());
  assert.equal(agentCan('backend-agent', 'write-code'), true);
  assert.equal(agentCan('research-agent', 'write-code'), false);
  assert.equal(agentCan('no-such-agent', 'read-repo'), false);
  assert.equal(agentCan('backend-agent', 'no-such-capability'), false);
  for (const slug of ALL_AGENT_SLUGS) {
    for (const never of ['delete', 'force-push', 'manage-secrets', 'approve-own-work']) {
      assert.equal(agentCan(slug, never), false, `${slug} must not hold ${never}`);
    }
  }
  // Dangerous actions need a named human, even for agents holding them.
  assert.equal(authorizeAgentAction({ slug: 'github-agent', capability: 'publish-repo' }).allowed, false);
  assert.equal(
    authorizeAgentAction({ slug: 'github-agent', capability: 'publish-repo', humanApprovedBy: 'security-agent' }).allowed,
    false,
  );
  const ok = authorizeAgentAction({ slug: 'github-agent', capability: 'publish-repo', humanApprovedBy: 'operator' });
  assert.equal(ok.allowed, true);
  assert.equal(ok.requiresHumanApproval, true);
  assert.equal(authorizeAgentAction({ slug: 'backend-agent', capability: 'deploy', humanApprovedBy: 'operator' }).allowed, false);
});

const CLEAN_FILES = [{ relativePath: 'src/index.ts', content: 'export const answer = 42;\n' }];
const CLEAN_MANIFEST = [
  { path: 'package.json', packageJsonText: JSON.stringify({ name: 'app', license: 'MIT', dependencies: { zod: '4.6.7' } }) },
];

test('reliability: independent security review approves clean, blocks high/self-review', () => {
  const approved = independentSecurityReview({
    builderSlug: 'backend-agent',
    reviewerSlug: 'security-agent',
    files: CLEAN_FILES,
    manifests: CLEAN_MANIFEST,
    actions: ['publish-repo'],
    humanApproval: { approvedBy: 'operator', actions: ['publish-repo'] },
  });
  assert.equal(approved.verdict, 'approve', approved.blockers.join('; '));
  assert.equal(approved.reviewerIndependent, true);

  const selfReview = independentSecurityReview({
    builderSlug: 'security-agent', reviewerSlug: 'security-agent', files: CLEAN_FILES,
  });
  assert.equal(selfReview.verdict, 'block');
  assert.match(selfReview.blockers.join(' '), /self-review/);

  const high = independentSecurityReview({
    builderSlug: 'backend-agent',
    reviewerSlug: 'testing-agent',
    files: [{ relativePath: 'src/db.ts', content: 'db.prepare(`SELECT * FROM t WHERE id = ${id}`);\n' }],
  });
  assert.equal(high.verdict, 'block');
  assert.ok(high.counts.high >= 1, JSON.stringify(high.counts));

  const unpinned = independentSecurityReview({
    builderSlug: 'backend-agent',
    reviewerSlug: 'security-agent',
    files: CLEAN_FILES,
    manifests: [{ path: 'package.json', packageJsonText: JSON.stringify({ name: 'app', license: 'MIT', dependencies: { leftpad: '*' } }) }],
  });
  assert.equal(unpinned.verdict, 'block');
  assert.match(unpinned.blockers.join(' '), /unpinned-dependency/);

  const needsHuman = independentSecurityReview({
    builderSlug: 'backend-agent', reviewerSlug: 'security-agent',
    files: CLEAN_FILES, manifests: CLEAN_MANIFEST, actions: ['deploy'],
  });
  assert.equal(needsHuman.verdict, 'needs-human-approval');

  const qualityHeld = independentSecurityReview({
    builderSlug: 'backend-agent', reviewerSlug: 'security-agent', files: CLEAN_FILES,
    quality: { slug: 'app', files: [{ path: 'README.md', content: '# App\n' }] },
  });
  assert.equal(qualityHeld.verdict, 'block');
  assert.match(qualityHeld.blockers.join(' '), /quality-gate/);
});

test('reliability: partial generation assessment + stale running reset', () => {
  assert.equal(assessGenerationCompleteness([]).status, 'empty');
  const partial = assessGenerationCompleteness(['README.md', 'src/index.ts']);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.resumable, true);
  assert.deepEqual(partial.missing.sort(), ['license', 'manifest', 'tests']);
  const complete = assessGenerationCompleteness([
    'README.md', 'vyntheryx.meta.json', 'LICENSE', 'tests/app.test.ts', 'src/index.ts',
  ]);
  assert.equal(complete.status, 'complete');

  const nowMs = Date.parse('2026-12-31T12:00:00Z');
  const input = [
    { id: 'stale', status: 'running', updatedAt: '2026-12-31T10:00:00Z' },
    { id: 'fresh', status: 'running', updatedAt: '2026-12-31T11:59:00Z' },
    { id: 'broken-stamp', status: 'running', updatedAt: 'not-a-date' },
    { id: 'done', status: 'done', updatedAt: '2026-12-30T10:00:00Z' },
  ];
  const { records, resetIds } = resetStaleRunning(input, { nowMs, staleMs: 35 * 60_000 });
  assert.deepEqual(resetIds.sort(), ['broken-stamp', 'stale']);
  assert.equal(records.find((r) => r.id === 'stale')?.status, 'queued');
  assert.equal(records.find((r) => r.id === 'fresh')?.status, 'running');
  assert.equal(input[0].status, 'running'); // input not mutated
});

test('reliability: DR restore-verify proves a backup copy, rejects corrupt/missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-dr-'));
  try {
    const livePath = path.join(dir, 'live.db');
    const live = new DatabaseSync(livePath);
    live.exec('CREATE TABLE generated_applications (id TEXT); CREATE TABLE workspaces (id TEXT);');
    live.prepare("INSERT INTO generated_applications VALUES ('a'), ('b')").run();
    live.prepare("INSERT INTO workspaces VALUES ('ws1')").run();
    const backupPath = path.join(dir, 'backup.db');
    const drill = runBackupDrill(live, backupPath);
    live.close();
    assert.equal(drill.ok, true);

    // Restore = open the copy as the database and prove it works.
    const restoredPath = path.join(dir, 'restored.db');
    fs.copyFileSync(backupPath, restoredPath);
    const verified = verifyRestoredBackup(restoredPath, {
      requiredTables: ['generated_applications', 'workspaces'],
      expectedSha256: drill.sha256,
    });
    assert.equal(verified.ok, true, verified.error ?? '');
    assert.equal(verified.integrity, 'ok');
    assert.equal(verified.tableCounts.generated_applications, 2);
    assert.equal(verified.restoredWritable, true);

    const missingTable = verifyRestoredBackup(restoredPath, { requiredTables: ['nope'] });
    assert.equal(missingTable.ok, false);
    assert.deepEqual(missingTable.missingTables, ['nope']);

    const corruptPath = path.join(dir, 'corrupt.db');
    fs.writeFileSync(corruptPath, 'this is not sqlite at all, just text bytes.....');
    assert.equal(verifyRestoredBackup(corruptPath).ok, false);
    assert.equal(verifyRestoredBackup(path.join(dir, 'absent.db')).ok, false);
    assert.equal(
      verifyRestoredBackup(restoredPath, { expectedSha256: '0'.repeat(64) }).ok,
      false,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reliability scripts: reproducible manifest verify + license scan flags', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-scripts-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/a.txt'), 'alpha\n');
    fs.writeFileSync(path.join(dir, 'src/b.txt'), 'beta\n');
    const manifestPath = path.join(dir, 'manifest.json');
    const run = (args: string[]) =>
      execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
    const made = JSON.parse(run([path.join(repoRoot, 'scripts/reproducible-build.mjs'), 'manifest', '--out', manifestPath, 'src']));
    assert.equal(made.fileCount, 2);
    // Deterministic: rebuilding the same tree yields the same hash.
    const remade = JSON.parse(run([path.join(repoRoot, 'scripts/reproducible-build.mjs'), 'manifest', '--out', path.join(dir, 'm2.json'), 'src']));
    assert.equal(remade.manifestHash, made.manifestHash);
    assert.equal(JSON.parse(run([path.join(repoRoot, 'scripts/reproducible-build.mjs'), 'verify', manifestPath])).ok, true);
    fs.writeFileSync(path.join(dir, 'src/a.txt'), 'tampered\n');
    const tampered = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/reproducible-build.mjs'), 'verify', manifestPath],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(tampered.status, 1);
    assert.match(tampered.stdout, /changed: src\/a\.txt/);

    const lock = {
      packages: {
        '': { name: 'root' },
        'node_modules/good': { version: '1.0.0', license: 'MIT' },
        'node_modules/weak': { version: '2.0.0', license: 'MPL-2.0' },
        'node_modules/choice': { version: '3.0.0', license: '(MIT OR GPL-3.0-only)' },
      },
    };
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    const scan = JSON.parse(run([path.join(repoRoot, 'scripts/license-scan.mjs')]));
    assert.equal(scan.ok, true);
    assert.equal(scan.counts.weak, 1);
    assert.equal(scan.flagged[0].name, 'weak');

    (lock.packages as Record<string, unknown>)['node_modules/bad'] = { version: '1.0.0', license: 'GPL-3.0-only' };
    (lock.packages as Record<string, unknown>)['node_modules/mystery'] = { version: '1.0.0' };
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    const bad = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/license-scan.mjs')],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /"kind": "strong"/);
    assert.match(bad.stdout, /"kind": "unknown"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
