import assert from 'node:assert/strict';
import test from 'node:test';
import { autofixJavaScript, autofixPython, autofixSecurityText, verifyFix } from '../autofix.mjs';

test('JS: loose equality, var, empty catch, console.log fixed; strings untouched', () => {
  const src = 'var x = 1;\nif (x == 1) console.log("a == b");\ntry { f(); } catch (e) {}\nconsole.log(x);\n';
  const { fixedSource, applied } = autofixJavaScript(src);
  assert.match(fixedSource, /let x = 1;/);
  assert.match(fixedSource, /x === 1/);
  assert.match(fixedSource, /"a == b"/); // string literal not rewritten
  assert.match(fixedSource, /catch \(e\) \{ console\.error\(e\); \}/);
  assert.ok(!/^\s*console\.log\(x\);/m.test(fixedSource));
  assert.ok(applied.length >= 4);
});

test('JS: == null idiom and redeclared var and eval are refused, not guessed', () => {
  const { fixedSource, refused } = autofixJavaScript('if (a == null) run();\nvar y = 1;\nvar y = 2;\neval(x);\n');
  assert.match(fixedSource, /a == null/);
  assert.match(fixedSource, /var y = 1;/);
  assert.ok(refused.some((r) => r.rule === 'loose-equality-null-idiom'));
  assert.ok(refused.some((r) => r.rule === 'var-redeclared'));
  assert.ok(refused.some((r) => r.rule === 'eval'));
});

test('Python: mutable default becomes None + guard; verify/yaml/bare-except fixed', () => {
  const src = 'import yaml\ndef f(items=[]):\n    return items\ntry:\n    g()\nexcept:\n    pass\ndata = yaml.load(raw)\nr = requests.get(u, verify=False)\n';
  const { fixedSource, applied } = autofixPython(src);
  assert.match(fixedSource, /def f\(items=None\):/);
  assert.match(fixedSource, / {4}items = \[\] if items is None else items/);
  assert.match(fixedSource, /except Exception:/);
  assert.match(fixedSource, /yaml\.safe_load\(raw\)/);
  assert.match(fixedSource, /verify=True/);
  assert.ok(applied.length >= 4);
});

test('Python: eval/pickle/shell refused with reasons', () => {
  const { refused, applied } = autofixPython('x = eval(s)\nd = pickle.loads(b)\nsubprocess.run(c, shell=True)\n');
  assert.equal(applied.length, 0);
  assert.ok(refused.length >= 3);
});

test('Security: weak-random/innerHTML/TLS fixed; leaked secret refused (rotate)', () => {
  const src = "const token = Math.random().toString(36);\nel.innerHTML = userHtml;\nconst o = { rejectUnauthorized: false };\n";
  const { fixedSource, applied } = autofixSecurityText(src);
  assert.match(fixedSource, /crypto\.randomUUID\(\)/);
  assert.match(fixedSource, /el\.textContent =/);
  assert.match(fixedSource, /rejectUnauthorized: true/);
  assert.ok(applied.length >= 3);
  const leak = autofixSecurityText('// key ghp_1234567890abcdefghij1234\n');
  assert.ok(leak.refused.some((r) => r.rule === 'leaked-secret'));
  assert.equal(leak.applied.length, 0);
});

test('verifyFix: cleared + no new findings = verified; new finding fails', () => {
  const before = [{ rule: 'loose-equality' }, { rule: 'var-declaration' }];
  const ok = verifyFix(before, [], [{ rule: 'loose-equality' }, { rule: 'var-declaration' }], true);
  assert.equal(ok.verified, true);
  assert.equal(ok.faultCleared, true);
  const bad = verifyFix(before, [{ rule: 'eval' }], [{ rule: 'loose-equality' }], true);
  assert.equal(bad.verified, false);
  assert.deepEqual(bad.newFindings, ['eval']);
  const syntax = verifyFix(before, [], [{ rule: 'loose-equality' }], false);
  assert.equal(syntax.verified, false);
});
