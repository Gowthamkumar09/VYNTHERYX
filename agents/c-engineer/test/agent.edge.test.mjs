import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgent } from '../src/agent.mjs';

test('#41 missing source file fails clearly, not idle', async () => {
  const r = await runAgent({ sourceFile: 'no-such-file-xyz.c', compile: true });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /not found/);
});

test('#41 compilation failure surfaces stderr, no crash', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c-edge-'));
  const prev = process.cwd();
  fs.writeFileSync(path.join(dir, 'bad.c'), 'int main(void) { this is not C; }\n');
  process.chdir(dir);
  try {
    const r = await runAgent({ sourceFile: 'bad.c', compile: true });
    assert.equal(r.status, 'failed');
    assert.equal(r.compiled, false);
    assert.ok(String(r.error).length > 0);
  } finally { process.chdir(prev); }
});
