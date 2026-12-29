// Regression: the bot shipped duplicate-code-scanner.mjs truncated
// mid-expression on 2026-12-28 (3259b08) and closed #51, because no
// test imported the file. Importing it here makes a truncated or
// syntactically invalid scanner fail the executed test suite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  normalizeCodeLines,
  planSafeRemoval,
  scanForDuplicateCode,
} from '../duplicate-code-scanner.mjs';

const SHARED = [
  'export function total(values) {',
  '  let sum = 0;',
  '  for (const value of values) {',
  '    sum += value;',
  '  }',
  '  return sum;',
  '}',
].join('\n');

test('normalize strips comments and blank lines but keeps strings', () => {
  const lines = normalizeCodeLines(
    [
      '// leading comment',
      'const url = "https://example.com"; // trailing comment',
      '',
      '/* block',
      '   comment */',
      'const n = 1;',
    ].join('\n'),
  );
  assert.deepEqual(
    lines.map((l) => l.text),
    ['const url = "https://example.com";', 'const n = 1;'],
  );
});

test('scan finds a duplicated block across files and ignores unique code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-dup-'));
  fs.writeFileSync(path.join(dir, 'a.mjs'), `${SHARED}\n`);
  fs.writeFileSync(path.join(dir, 'b.mjs'), `// copy\n${SHARED}\n`);
  fs.writeFileSync(path.join(dir, 'c.mjs'), 'export const unique = 42;\n');

  const groups = scanForDuplicateCode(dir, { minLines: 5 });
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].occurrences.map((o) => o.file),
    ['a.mjs', 'b.mjs'],
  );
  assert.equal(groups[0].occurrences[0].startLine, 1);
  assert.equal(groups[0].occurrences[1].startLine, 2);
});

test('removal plan keeps the first copy and never deletes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-dup-'));
  fs.writeFileSync(path.join(dir, 'a.mjs'), `${SHARED}\n`);
  fs.writeFileSync(path.join(dir, 'b.mjs'), `${SHARED}\n`);

  const plan = planSafeRemoval(scanForDuplicateCode(dir, { minLines: 5 }));
  assert.equal(plan.length, 1);
  assert.equal(plan[0].keep.file, 'a.mjs');
  assert.deepEqual(
    plan[0].removeCandidates.map((o) => o.file),
    ['b.mjs'],
  );
  assert.equal(plan[0].action, 'manual-review');
  assert.equal(fs.existsSync(path.join(dir, 'b.mjs')), true);
});
