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

import {
  autofixFrontendMarkup, autofixCiWorkflow, autofixDockerfile,
  autofixPackageDependencies, autofixSqlMigration, autofixMarkdown,
  autofixRoutes, autofixTestSource, autofixCSource, autofixCppSource,
  autofixJavaSource, autofixExperimentConfig, autofixPromptSchema,
  autofixBranchName, autofixQualityFiles, autofixRefusalOnly,
} from '../autofix.mjs';

test('round4 frontend: lang/viewport/rel/button, alt refused', () => {
  const fix = autofixFrontendMarkup('<html><head></head><body><img src="a.png"><button>Go</button></body></html>');
  assert.match(fix.fixedSource, /lang="en"/);
  assert.match(fix.fixedSource, /name="viewport"/);
  assert.match(fix.fixedSource, /type="button"/);
  assert.ok(fix.refused.some((r) => r.rule === 'img-alt'));
  const inForm = autofixFrontendMarkup('<html lang="en"><body><form><button>Send</button></form></body></html>');
  assert.ok(!inForm.fixedSource.includes('type="button"'));
  assert.ok(inForm.refused.some((r) => r.rule === 'button-type'));
});

test('round4 devops/deployment/dependency/database/docs', () => {
  const ci = autofixCiWorkflow('name: CI\non: push\njobs:\n  b:\n    runs-on: ubuntu-latest\n');
  assert.match(ci.fixedSource, /permissions:\n {2}contents: read/);
  assert.match(ci.fixedSource, /concurrency:/);
  assert.match(ci.fixedSource, /timeout-minutes: 30/);
  const docker = autofixDockerfile('FROM node:20\nCOPY package-lock.json ./\nRUN npm install\nCMD ["node","x.js"]\n');
  assert.match(docker.fixedSource, /npm ci/);
  assert.match(docker.fixedSource, /USER node/);
  const pkg = autofixPackageDependencies({ dependencies: { a: '1.0.0' }, devDependencies: { a: '1.0.0' } });
  assert.equal(pkg.fixedPkg.devDependencies.a, undefined);
  const sql = autofixSqlMigration('CREATE TABLE p (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id));');
  assert.match(sql.fixedSource, /CREATE INDEX IF NOT EXISTS idx_p_user_id ON p\(user_id\)/);
  const md = autofixMarkdown('# T\n\n### Deep\n\n```\nnpm test\n');
  assert.match(md.fixedSource, /## Deep/);
  assert.match(md.fixedSource, /```bash/);
});

test('round4 backend/testing/c/cpp/java', () => {
  const routes = autofixRoutes([{ method: 'GET', path: '/users' }, { method: 'GET', path: '/users' }]);
  assert.equal(routes.fixedRoutes.filter((r) => r.path === '/users').length, 1);
  assert.ok(routes.fixedRoutes.some((r) => r.path === '/health'));
  const tst = autofixTestSource("test.only('a', () => {});\n");
  assert.ok(!tst.fixedSource.includes('.only'));
  const c = autofixCSource('int main(){ char b[8]; gets(b); }');
  assert.match(c.fixedSource, /fgets\(b, sizeof\(b\), stdin\)/);
  const cpp = autofixCppSource('int f(double x){ return (int)x; }', 'u.hpp');
  assert.match(cpp.fixedSource, /#pragma once/);
  assert.match(cpp.fixedSource, /static_cast<int>\(x\)/);
  const java = autofixJavaSource('class M { void f(){ try { g(); } catch (Exception e) {} } }');
  assert.match(java.fixedSource, /throw new IllegalStateException\(e\)/);
});

test('round4 ai-ml/generative/github/quality/refusal-only', () => {
  const cfg = autofixExperimentConfig({ target: 'y', featureNames: ['x', 'y'] });
  assert.equal(cfg.fixedConfig.seed, 42);
  assert.deepEqual(cfg.fixedConfig.featureNames, ['x']);
  const spec = autofixPromptSchema({ systemInstruction: 'Extract fields from documents carefully and completely please.', expectJson: true, jsonSchema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } });
  assert.equal(spec.fixedSpec.jsonSchema.additionalProperties, false);
  assert.equal(autofixBranchName('Fix Null User!').fixedBranch, 'fix/fix-null-user');
  const q = autofixQualityFiles([{ path: 'a.js', content: 'const x = 1;  ' }]);
  assert.ok(q.fixedFiles[0].content.endsWith('\n'));
  assert.ok(!q.fixedFiles[0].content.includes('  \n'));
  const refusal = autofixRefusalOnly('research-agent');
  assert.equal(refusal.applied.length, 0);
  assert.match(refusal.refused[0].reason, /invent/);
});

test('JS: regex literals are never rewritten or flagged as eval', () => {
  const src = 'const re = /[^=!<>]==(?!=)|!=(?!=)/;\nconst e = /\\beval\\s*\\(/;\nif (a == b) run();\nconst q = x / y;\n';
  const { fixedSource, applied, refused } = autofixJavaScript(src);
  assert.ok(fixedSource.includes('/[^=!<>]==(?!=)|!=(?!=)/'));
  assert.match(fixedSource, /a === b/);
  assert.equal(applied.length, 1);
  assert.equal(refused.length, 0);
});

test('frontend: <HTMLDivElement> generic is not the <html> root element', async () => {
  const { autofixFrontendMarkup } = await import('../autofix.mjs');
  const src = 'const r = useRef<HTMLDivElement | null>(null);\n<button onClick={go}>Go</button>\n';
  const { fixedSource, applied } = autofixFrontendMarkup(src, 'Page.tsx');
  assert.ok(fixedSource.includes('useRef<HTMLDivElement | null>'));
  assert.ok(!applied.some((a) => a.rule === 'html-lang'));
  assert.ok(fixedSource.includes('<button type="button"'));
});
