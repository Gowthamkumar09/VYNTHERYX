import test from 'node:test';
import assert from 'node:assert/strict';
import { auditJavaSource } from '../src/agent.mjs';

test('validates Java class naming and Runtime.exec hygiene', () => {
  const res = auditJavaSource('public class App { public static void main(String[] a) {} }', 'App');
  assert.equal(res.ok, true);
  const bad = auditJavaSource('public class Other { void f() { Runtime.getRuntime().exec("sh"); } }', 'App');
  assert.equal(bad.ok, false);
  assert.equal(bad.issues.length, 2);
});

import { runAgent } from '../src/agent.mjs';

test('System.out, printStackTrace, empty catch, SQL concat', () => {
  const code = [
    'public class App {',
    '  void run() {',
    '    System.out.println("hi");',
    '    try { work(); } catch (java.io.IOException e) {',
    '    }',
    '    try { work(); } catch (Exception e) { e.printStackTrace(); }',
    '    stmt.executeQuery("SELECT * FROM t WHERE id=" + id);',
    '  }',
    '}',
  ].join('\n');
  const audit = auditJavaSource(code, 'App');
  const rules = audit.details.map((d) => d.rule);
  for (const rule of ['system-out', 'empty-catch', 'print-stack-trace', 'string-concat-sql']) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.equal(audit.details.find((d) => d.rule === 'system-out').line, 3);
  assert.equal(audit.ok, false);
});

test('empty Java input is honest idle', async () => {
  assert.equal(auditJavaSource('').idle, true);
  assert.equal((await runAgent({ code: '' })).status, 'idle');
  assert.equal((await runAgent({ code: 'public class App {}' })).status, 'completed');
});

test('structural: System.out in comment/string is not a finding; empty catch brace-matched', () => {
  const code = [
    'public class App {',
    '  // System.out.println("comment");',
    '  String s = "System.out.println(x)";',
    '  void run() { try { work(); } catch (java.io.IOException e) {',
    '    // TODO handle',
    '  } }',
    '}',
  ].join('\n');
  const audit = auditJavaSource(code, 'App');
  assert.equal(audit.analysis, 'structural-tokenizer');
  assert.ok(!audit.details.some((d) => d.rule === 'system-out'));
  // catch body contains only a comment -> still empty after stripping
  assert.ok(audit.details.some((d) => d.rule === 'empty-catch' && d.line === 4));
  assert.ok(audit.methods.includes('run'));
});
