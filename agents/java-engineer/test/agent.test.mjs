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
