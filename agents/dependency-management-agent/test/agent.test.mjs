import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPackageDependencies } from '../src/agent.mjs';

test('flags unpinned wildcards and duplicate dependencies', () => {
  const bad = auditPackageDependencies({ dependencies: { foo: '*', bar: '^1.0.0' }, devDependencies: { bar: '^1.0.0' } });
  assert.equal(bad.clean, false);
  assert.equal(bad.warnings.length, 2);
  const ok = auditPackageDependencies({ dependencies: { zod: '^3.24.0' } });
  assert.equal(ok.clean, true);
});
