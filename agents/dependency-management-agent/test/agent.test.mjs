import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPackageDependencies, auditWorkspaceDependencies } from '../src/agent.mjs';

test('flags unpinned wildcards and duplicate dependencies', () => {
  const bad = auditPackageDependencies({ dependencies: { foo: '*', bar: '^1.0.0' }, devDependencies: { bar: '^1.0.0' } });
  assert.equal(bad.clean, false);
  assert.equal(bad.warnings.length, 2);
  const ok = auditPackageDependencies({ dependencies: { zod: '^3.24.0' } });
  assert.equal(ok.clean, true);
});

test('workspace scan audits every package, not just root', () => {
  const audit = auditWorkspaceDependencies([
    { name: 'package.json', pkg: {} },
    { name: 'apps/api/package.json', pkg: { dependencies: { zod: '*', react: '^19.0.0' } } },
    { name: 'apps/web/package.json', pkg: { dependencies: { react: '^18.0.0' } } },
  ]);
  assert.equal(audit.packagesScanned, 3);
  assert.equal(audit.totalDependencies, 3);
  assert.equal(audit.clean, false);
  assert.ok(audit.warnings.some((w) => w.includes('apps/api') && w.includes('zod')));
  assert.ok(audit.warnings.some((w) => w.includes('Version mismatch') && w.includes('react')));
});

import { classifyPinning } from '../src/agent.mjs';

test('pinning quality, outdated-range risk and missing license advisories', () => {
  assert.equal(classifyPinning('1.2.3'), 'exact');
  assert.equal(classifyPinning('^1.2.3'), 'caret');
  assert.equal(classifyPinning('>=2.0.0'), 'open-range');
  assert.equal(classifyPinning('workspace:*'), 'local');
  const audit = auditPackageDependencies({
    dependencies: { a: '>=2.0.0', b: '^0.4.1', c: '1.0.0', d: '~3.1.0' },
  });
  assert.equal(audit.clean, true); // advisories do not flip clean
  assert.equal(audit.license, null);
  assert.ok(audit.advisories.some((x) => x.includes('license')));
  assert.ok(audit.advisories.some((x) => x.includes('"a"') && x.includes('open range')));
  assert.ok(audit.advisories.some((x) => x.includes('"b"') && x.includes('pre-1.0')));
  assert.equal(audit.pinning.exact, 1);
  assert.equal(audit.pinningQuality, 0.5);
  const licensed = auditPackageDependencies({ license: 'MIT', engines: { node: '>=20' }, dependencies: { c: '1.0.0' } });
  assert.deepEqual(licensed.advisories, []);
});

test('workspace audit reports duplicate deps across packages with advisories', () => {
  const audit = auditWorkspaceDependencies([
    { name: 'apps/api/package.json', pkg: { license: 'MIT', dependencies: { zod: '^3.0.0' } } },
    { name: 'apps/web/package.json', pkg: { dependencies: { zod: '^3.0.0' } } },
  ]);
  assert.equal(audit.duplicateDependencies.length, 1);
  assert.deepEqual(audit.duplicateDependencies[0].declaredIn,
    ['apps/api/package.json', 'apps/web/package.json']);
  assert.ok(audit.advisories.some((x) => x.includes('apps/web') && x.includes('license')));
});
