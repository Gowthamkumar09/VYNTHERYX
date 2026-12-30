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

test('bare except, mutable default, shell=True, swallowed exception, main guard advisory', () => {
  const code = [
    'import subprocess',
    'def collect(item, bucket=[]):',
    '    bucket.append(item)',
    '    return bucket',
    'try:',
    '    risky()',
    'except:',
    '    pass',
    'subprocess.run(cmd, shell=True)',
    'collect(1)',
  ].join('\n');
  const audit = auditPythonCode(code);
  const byRule = Object.fromEntries(audit.details.map((d) => [d.rule, d]));
  assert.equal(byRule['mutable-default'].line, 2);
  assert.equal(byRule['bare-except'].line, 7);
  assert.equal(byRule['swallowed-exception'].line, 7);
  assert.equal(byRule['shell-true'].line, 9);
  assert.equal(audit.hasMainGuard, false);
  assert.ok(audit.advisories.some((a) => a.includes('__main__')));
  const guarded = auditPythonCode('def main():\n    pass\n\nif __name__ == "__main__":\n    main()\n');
  assert.equal(guarded.hasMainGuard, true);
  assert.deepEqual(guarded.advisories, []);
  assert.equal(guarded.ok, true);
});
