import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCSource } from '../src/agent.mjs';

test('flags unsafe C buffer functions cleanly', () => {
  const unsafe = auditCSource('#include <stdio.h>\nint main(void){ char b[8]; gets(b); strcpy(b, "x"); return 0; }');
  assert.equal(unsafe.safe, false);
  assert.equal(unsafe.hazards.length, 2);
  const safe = auditCSource('#include <stdio.h>\nint main(void){ return 0; }');
  assert.equal(safe.safe, true);
  assert.equal(safe.hasMain, true);
});
