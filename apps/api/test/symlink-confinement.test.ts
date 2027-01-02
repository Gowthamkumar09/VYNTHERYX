import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { indexRepoFiles } from '../src/engine/advanced.js';
import { verifyNodeApplication } from '../src/engine/app-factory.js';
import { GithubEcosystemEngine } from '../src/engine/github-ecosystem.js';
import { safeResolveWithin } from '../src/security/validation.js';

// VY-006..008: symlink-safe path confinement. A symlink inside a repo/app
// (file, directory, dangling, or nested component) must never let a read
// or write land outside the root.

function fixture(): { root: string; outside: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-sym-root-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-sym-out-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');
  fs.mkdirSync(path.join(outside, 'dir'));
  fs.writeFileSync(path.join(outside, 'dir', 'nested.txt'), 'outside-nested');
  return { root, outside };
}

test('safeResolveWithin rejects symlink file, dir, dangling and nested links', () => {
  const { root, outside } = fixture();
  fs.mkdirSync(path.join(root, 'real'));
  fs.writeFileSync(path.join(root, 'real', 'ok.txt'), 'ok');
  // Symlink to an outside file.
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
  // Symlink to an outside directory, read through it.
  fs.symlinkSync(path.join(outside, 'dir'), path.join(root, 'linkdir'));
  // Dangling symlink: target does not exist (VY-007 write escape).
  fs.symlinkSync(
    path.join(outside, 'created.txt'),
    path.join(root, 'dangling.txt'),
  );
  // Nested: real dir containing a symlinked component.
  fs.symlinkSync(
    path.join(outside, 'dir'),
    path.join(root, 'real', 'nested-link'),
  );
  fs.symlinkSync(
    path.join(outside, 'missing.txt'),
    path.join(root, 'real', 'nested-dangling.txt'),
  );
  // Even a symlink pointing back inside the root is rejected.
  fs.symlinkSync(
    path.join(root, 'real', 'ok.txt'),
    path.join(root, 'inside-link.txt'),
  );

  for (const rel of [
    'link.txt',
    'linkdir',
    'linkdir/nested.txt',
    'dangling.txt',
    'real/nested-link/nested.txt',
    'real/nested-dangling.txt',
    'inside-link.txt',
    '../secret.txt',
    'real/../../secret.txt',
    '/etc/passwd',
  ]) {
    assert.throws(
      () => safeResolveWithin(root, rel),
      /Symlink escapes|Path escapes|Invalid relative/,
      rel,
    );
  }

  // The dangling-link write escape from the audit cannot happen: the
  // helper throws before any write, so the outside target is not created.
  assert.equal(fs.existsSync(path.join(outside, 'created.txt')), false);

  // Real files and not-yet-existing tails below real dirs still resolve.
  assert.equal(
    fs.readFileSync(safeResolveWithin(root, 'real/ok.txt'), 'utf8'),
    'ok',
  );
  assert.equal(
    fs.readFileSync(safeResolveWithin(root, './real//ok.txt'), 'utf8'),
    'ok',
  );
  const fresh = safeResolveWithin(root, 'real/new/deep/file.txt');
  assert.ok(fresh.startsWith(fs.realpathSync(root) + path.sep));
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  fs.writeFileSync(safeResolveWithin(root, 'real/new/deep/file.txt'), 'new');
  assert.equal(fs.readFileSync(fresh, 'utf8'), 'new');
});

test('indexRepoFiles never indexes symlinked files or directories', () => {
  const { root, outside } = fixture();
  const src = path.join(root, 'apps', 'api', 'src');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'real.ts'), 'export const realMarker = 1;\n');
  fs.writeFileSync(
    path.join(outside, 'evil.ts'),
    'export const outsideMarker = 2;\n',
  );
  fs.symlinkSync(path.join(outside, 'evil.ts'), path.join(src, 'linked.ts'));
  fs.symlinkSync(outside, path.join(src, 'linked-dir'));
  fs.symlinkSync(path.join(outside, 'missing.ts'), path.join(src, 'dangling.ts'));

  const chunks = indexRepoFiles(root);
  const text = chunks.map((c) => c.text).join('\n');
  assert.ok(text.includes('realMarker'));
  assert.ok(!text.includes('outsideMarker'));
  assert.ok(!text.includes('outside-secret'));
  assert.deepEqual(
    [...new Set(chunks.map((c) => c.path))],
    ['apps/api/src/real.ts'],
  );
});

test('scanRepoFilesForSecrets blocks symlinked paths instead of reading them', () => {
  const { root, outside } = fixture();
  fs.writeFileSync(path.join(root, 'ok.ts'), 'export const ok = 1;\n');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.ts'));
  fs.symlinkSync(path.join(outside, 'dir'), path.join(root, 'linkdir'));
  fs.symlinkSync(path.join(outside, 'missing.ts'), path.join(root, 'dangling.ts'));

  const engine = new GithubEcosystemEngine(
    {} as never,
    {} as never,
  );
  engine.scanRepoFilesForSecrets(root, ['ok.ts', 'absent.ts']);
  for (const rel of ['link.ts', 'linkdir/nested.txt', 'dangling.ts']) {
    assert.throws(
      () => engine.scanRepoFilesForSecrets(root, [rel]),
      /Security block/,
      rel,
    );
  }
});

test('verifyNodeApplication ignores symlinked tests and package.json', async () => {
  const { root, outside } = fixture();
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"x"}\n');
  fs.writeFileSync(path.join(root, 'server.mjs'), 'export const x = 1;\n');
  fs.mkdirSync(path.join(root, 'test'));
  fs.writeFileSync(
    path.join(root, 'test', 'real.test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert';\ntest('ok', () => assert.equal(1, 1));\n",
  );
  // A symlinked test outside the app must not be executed.
  fs.writeFileSync(
    path.join(outside, 'evil.test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert';\ntest('evil', () => assert.equal(1, 2));\n",
  );
  fs.symlinkSync(
    path.join(outside, 'evil.test.mjs'),
    path.join(root, 'test', 'evil.test.mjs'),
  );

  const res = await verifyNodeApplication(root);
  assert.equal(res.buildOk, true, res.buildLog);
  assert.equal(res.testOk, true, res.testLog);

  // A symlinked package.json is treated as missing, never read through.
  fs.rmSync(path.join(root, 'package.json'));
  fs.writeFileSync(path.join(outside, 'package.json'), '{"name":"evil"}\n');
  fs.symlinkSync(
    path.join(outside, 'package.json'),
    path.join(root, 'package.json'),
  );
  const res2 = await verifyNodeApplication(root);
  assert.equal(res2.buildOk, false);
  assert.match(res2.buildLog, /package\.json missing/);
});
