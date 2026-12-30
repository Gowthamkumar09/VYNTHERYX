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
