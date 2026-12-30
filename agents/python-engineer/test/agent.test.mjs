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
import { auditPythonFiles, runAgent } from '../src/agent.mjs';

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

test('multi-file audit compile-checks every file and names failures', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'py-multi-'));
  const good = path.join(dir, 'good.py');
  const bad = path.join(dir, 'bad.py');
  fs.writeFileSync(good, 'x = 1\n');
  fs.writeFileSync(bad, 'def broken(:\n');
  const scan = await auditPythonFiles([good, bad]);
  assert.equal(scan.filesScanned, 2);
  assert.equal(scan.compileFailures.length, 1);
  assert.equal(scan.compileFailures[0].file, bad);
  const res = await runAgent({ files: [good] });
  assert.equal(res.status, 'completed');
  assert.equal(res.scan.filesScanned, 1);
});

import { auditPythonCodeAst } from '../src/agent.mjs';
test('AST: eval in string/comment and obj.eval are not findings; real eval/mutable-default are', async () => {
  const code = [
    's = "eval(x)"  # eval(y)',
    'eval(z)',
    'obj.eval(z)',
    'def collect(item, bucket=[]):',
    '    return bucket',
  ].join('\n');
  const audit = await auditPythonCodeAst(code);
  assert.equal(audit.ast, true);
  assert.deepEqual(audit.details.map((d) => [d.rule, d.line]), [
    ['eval-exec', 2], ['mutable-default', 4],
  ]);
  const scan = await auditPythonFiles([]);
  assert.equal(scan.filesScanned, 0);
});
