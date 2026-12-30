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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgent } from '../src/agent.mjs';

test('compiles a real file via python3/python fallback', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'py-')), 'ok.py');
  fs.writeFileSync(file, 'x = 1\n');
  const res = await runAgent({ file });
  assert.equal(res.status, 'completed');
  assert.equal(res.compiled, true);
  assert.ok(['python3', 'python'].includes(res.interpreter));
});
