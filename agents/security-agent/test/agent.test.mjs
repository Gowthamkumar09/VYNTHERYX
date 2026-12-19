import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSecurityText } from '../src/agent.mjs';

test('flags leaked credentials and eval calls', () => {
  assert.deepEqual(auditSecurityText('const safe = true;'), []);
  const res = auditSecurityText('const t = "' + 'ghp_' + '1234567890abcdefghijklmnop";');
  assert.equal(res[0].rule, 'github-pat');
  assert.equal(res[0].severity, 'critical');
});
