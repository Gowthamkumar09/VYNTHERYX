import test from 'node:test';
import assert from 'node:assert/strict';
import { validateNodePackageJson, runAgent } from '../src/agent.mjs';

test('validates Node ESM package manifest and syntax check', async () => {
  assert.equal(validateNodePackageJson({ name: 'x' }).ok, false);
  const res = await runAgent({ file: './src/agent.mjs' });
  assert.equal(res.syntaxOk, true);
});
