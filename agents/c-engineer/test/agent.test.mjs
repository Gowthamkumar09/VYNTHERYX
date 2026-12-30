import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCSource, validateSourceFilename, runAgent } from '../src/agent.mjs';

test('flags unsafe C buffer functions cleanly', () => {
  const unsafe = auditCSource('#include <stdio.h>\nint main(void){ char b[8]; gets(b); strcpy(b, "x"); return 0; }');
  assert.equal(unsafe.safe, false);
  assert.equal(unsafe.hazards.length, 2);
  const safe = auditCSource('#include <stdio.h>\nint main(void){ return 0; }');
  assert.equal(safe.safe, true);
  assert.equal(safe.hasMain, true);
});

test('rejects malicious C filenames, accepts valid', async () => {
  for (const bad of ['x.c; rm -rf /', '../etc/passwd.c', '-oevil.c', 'a b.c', '/tmp/x.c', 'x.c$(whoami)']) {
    assert.throws(() => validateSourceFilename(bad), /Invalid C source/);
    await assert.rejects(() => runAgent({ sourceFile: bad, compile: true }), /Invalid C source/);
  }
  assert.equal(validateSourceFilename('src/main.c'), 'src/main.c');
});

test('strcat/sprintf/scanf hazards, malloc without free or NULL check', () => {
  const code = [
    '#include <stdlib.h>',
    'int main(void) {',
    '  char buf[16];',
    '  strcat(buf, input);',
    '  sprintf(buf, "%s", input);',
    '  scanf("%s", buf);',
    '  int *p = malloc(64);',
    '  p[0] = 1;',
    '  return 0;',
    '}',
  ].join('\n');
  const audit = auditCSource(code);
  const rules = audit.details.map((d) => d.rule);
  for (const rule of ['strcat', 'sprintf', 'scanf-unbounded', 'alloc-without-free', 'malloc-unchecked']) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.equal(audit.details.find((d) => d.rule === 'strcat').line, 4);
  const tidy = auditCSource(
    '#include <stdlib.h>\nint main(void) { int *p = malloc(64); if (p == NULL) return 1; free(p); return 0; }',
  );
  assert.equal(tidy.safe, true);
});

test('empty C input is honest idle', async () => {
  assert.equal(auditCSource('  \n').idle, true);
  assert.equal((await runAgent({ code: '' })).status, 'idle');
});
