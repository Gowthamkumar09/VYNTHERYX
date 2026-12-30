import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSecurityText } from '../src/agent.mjs';

test('flags leaked credentials and eval calls', () => {
  assert.deepEqual(auditSecurityText('const safe = true;'), []);
  const res = auditSecurityText('const t = "' + 'ghp_' + '1234567890abcdefghijklmnop";');
  assert.equal(res[0].rule, 'github-pat');
  assert.equal(res[0].severity, 'critical');
});

import { runAgent } from '../src/agent.mjs';

test('flags innerHTML, SQL concat, weak crypto, CORS *, hardcoded password with line numbers', async () => {
  const code = [
    'const ok = 1;',
    'el.innerHTML = userInput;',
    'db.query("SELECT * FROM users WHERE id = " + id);',
    'const password = "hunter2secret";',
    "app.use(cors({ origin: '*' }));",
    "createHash('md5').update(data);",
  ].join('\n');
  const findings = auditSecurityText(code);
  const byRule = Object.fromEntries(findings.map((f) => [f.rule, f]));
  assert.equal(byRule['unsafe-inner-html'].line, 2);
  assert.equal(byRule['unsafe-inner-html'].severity, 'high');
  assert.equal(byRule['sql-string-concat'].line, 3);
  assert.equal(byRule['hardcoded-password'].line, 4);
  assert.equal(byRule['cors-wildcard'].line, 5);
  assert.equal(byRule['weak-crypto'].line, 6);
  const res = await runAgent({ text: code });
  assert.equal(res.bySeverity.high, 3);
  // Env-sourced and placeholder passwords are not hardcoded secrets.
  assert.deepEqual(auditSecurityText('const password = process.env.DB_PASSWORD;'), []);
  assert.deepEqual(auditSecurityText('password: "changeme"'), []);
});
