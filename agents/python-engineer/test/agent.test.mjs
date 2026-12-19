import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPythonCode } from '../src/agent.mjs';

test('detects unsafe Python patterns and recognizes tests', () => {
  const bad = auditPythonCode('import pickle\nres = eval("1+1")\npickle.loads(b"")');
  assert.equal(bad.ok, false);
  assert.equal(bad.findings.length, 2);
  const good = auditPythonCode('import unittest\ndef test_ok(): assert True');
  assert.equal(good.ok, true);
  assert.equal(good.hasTests, true);
});
