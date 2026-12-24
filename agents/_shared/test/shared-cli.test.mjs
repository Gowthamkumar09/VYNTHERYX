import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { walkSourceFiles } from '../cli.mjs';

test('walkSourceFiles finds matching files and skips node_modules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-shared-'));
  fs.writeFileSync(path.join(dir, 'a.mjs'), '');
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'b.mjs'), '');
  const found = walkSourceFiles(dir, /\.mjs$/).map((f) => path.basename(f));
  assert.deepEqual(found, ['a.mjs']);
  fs.rmSync(dir, { recursive: true, force: true });
});
