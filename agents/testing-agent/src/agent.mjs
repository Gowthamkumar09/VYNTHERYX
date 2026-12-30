import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixTestSource, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function discoverTests(rootDir) {
  return walkSourceFiles(rootDir, /\.test\.(m?js)$/);
}

/** Static quality audit of test sources: catches fake-done test smells. */
export function auditTestSource(code, file = '') {
  const text = String(code || '');
  const findings = [];
  const lines = text.split('\n');
  const count = (re) => (text.match(re) || []).length;
  const tests = count(/\b(?:test|it)\s*\(/g);
  const assertions = count(/\bassert\.|\bexpect\s*\(/g);
  lines.forEach((line, i) => {
    if (/\.(?:only)\s*\(/.test(line)) findings.push({ rule: 'focused-test', severity: 'high', line: i + 1, file });
    if (/\.(?:skip|todo)\s*\(|\btodo\s*:/.test(line)) findings.push({ rule: 'skipped-test', severity: 'medium', line: i + 1, file });
    if (/assert\.(?:ok|equal|strictEqual)\s*\(\s*(?:true|1\s*,\s*1|'x'\s*,\s*'x')/.test(line))
      findings.push({ rule: 'tautological-assertion', severity: 'high', line: i + 1, file });
    if (/setTimeout\s*\([^,]+,\s*\d{4,}/.test(line)) findings.push({ rule: 'long-sleep-flake-risk', severity: 'medium', line: i + 1, file });
    if (/\bMath\.random\s*\(/.test(line)) findings.push({ rule: 'random-in-test', severity: 'medium', line: i + 1, file, message: 'Math.random() in a test makes failures irreproducible; seed it or use fixed fixtures.' });
    if (/\bfetch\s*\(\s*['"]https?:\/\/(?!localhost|127\.0\.0\.1)/.test(line)) findings.push({ rule: 'real-network-in-test', severity: 'high', line: i + 1, file, message: 'Test calls a real external URL; it will flake offline/rate-limited — stub the network.' });
    if (/\b(?:sleep|delay|wait)\s*\(\s*\d+\s*\)|await\s+new\s+Promise\s*\([^)]*setTimeout/.test(line)) findings.push({ rule: 'sleep-in-test', severity: 'medium', line: i + 1, file, message: 'Fixed sleep in a test is slow and flaky; wait for the condition/event instead.' });
    if (/\bconsole\.(log|debug)\s*\(/.test(line)) findings.push({ rule: 'console-in-test', severity: 'low', line: i + 1, file, message: 'console.log in a test is noise, not an assertion; assert the value instead.' });
    if (/\.toMatchSnapshot\s*\(|\.toMatchInlineSnapshot\s*\(/.test(line)) findings.push({ rule: 'snapshot-test', severity: 'low', line: i + 1, file, message: 'Snapshot assertions pass by re-recording; assert the meaningful fields explicitly.' });
    if (/useFakeTimers\s*\(/.test(text) && !/useRealTimers\s*\(/.test(text)) findings.push({ rule: 'fake-timer-not-restored', severity: 'medium', line: 1, file, message: 'Fake timers installed but never restored; later tests inherit frozen time.' });
    if (/\bexpect\s*\([^)]*\)\s*;/.test(line)) findings.push({ rule: 'assertion-no-matcher', severity: 'high', line: i + 1, file, message: 'expect(x) with no matcher asserts nothing; the test cannot fail.' });
  });
  // Shared mutable state mutated by tests with no reset hook: order
  // dependence — tests pass alone, fail together (or vice versa).
  const sharedDecl = text.match(/^(?:let|var)\s+(\w+)\s*=/m);
  if (sharedDecl && tests > 1 && !/\b(?:beforeEach|before|afterEach|after)\s*\(/.test(text)) {
    const mutations = (text.match(new RegExp(`\\b${sharedDecl[1]}\\s*(?:\\+\\+|--|[+\\-*/]?=(?!=)|\\.push\\s*\\()`, 'g')) || []).length;
    if (mutations > 1) findings.push({ rule: 'shared-mutable-state', severity: 'medium', line: 1, file, message: `Module-level "${sharedDecl[1]}" is mutated across tests with no beforeEach/afterEach reset; tests become order-dependent.` });
  }
  if (tests > 0 && assertions === 0) findings.push({ rule: 'no-assertions', severity: 'high', line: 1, file });
  // Helpers defined in this file that themselves assert (round 6 context):
  // a test calling expectUser() does assert, indirectly. A helper with no
  // assertion does not count — calling it is still fake coverage.
  const assertingHelpers = new Set();
  for (const m of text.matchAll(/(?:function\s+(\w+)\s*\([^)]*\)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)\s*\{([\s\S]*?)\n\}/g)) {
    if (/\bassert\.|\bexpect\s*\(/.test(m[3])) assertingHelpers.add(m[1] || m[2]);
  }
  // Per-test: a test whose own body (up to the next test) asserts nothing
  // passes by merely not throwing — fake coverage even if siblings assert.
  if (tests > 1 || assertions > 0) {
    const starts = [...text.matchAll(/\b(?:test|it)\s*\(\s*['"`]([^'"`]{0,80})/g)];
    starts.forEach((m, idx) => {
      const body = text.slice(m.index, idx + 1 < starts.length ? starts[idx + 1].index : text.length);
      const viaHelper = [...assertingHelpers].some((h) => new RegExp(`\\b${h}\\s*\\(`).test(body));
      if (!/\bassert\.|\bexpect\s*\(|\bshould\b/.test(body) && !viaHelper) {
        findings.push({
          rule: 'assertion-free-test', severity: 'high',
          line: text.slice(0, m.index).split('\n').length, file,
          message: `Test "${m[1]}" contains no assertion; it passes by not throwing.`,
        });
      }
    });
  }
  return { file, tests, assertions, assertionsPerTest: tests ? +(assertions / tests).toFixed(2) : null, findings };
}

export function auditTestFiles(files) {
  const perFile = files.map((f) => {
    try { return auditTestSource(fs.readFileSync(f, 'utf8'), f); }
    catch { return { file: f, tests: 0, assertions: 0, assertionsPerTest: null, findings: [{ rule: 'unreadable', severity: 'medium', line: 0, file: f }] }; }
  });
  const findings = perFile.flatMap((r) => r.findings);
  return {
    files: perFile.length,
    tests: perFile.reduce((a, r) => a + r.tests, 0),
    assertions: perFile.reduce((a, r) => a + r.assertions, 0),
    findings,
    bySeverity: findings.reduce((a, f) => ((a[f.severity] = (a[f.severity] || 0) + 1), a), {}),
  };
}

/** Parse node:test TAP/spec summary counts from real runner output. */
export function parseTestOutput(output) {
  const text = String(output || '');
  const grab = (label) => { const m = text.match(new RegExp(`(?:#|ℹ)\\s*${label}\\s+(\\d+)`)); return m ? Number(m[1]) : null; };
  return { tests: grab('tests'), pass: grab('pass'), fail: grab('fail'), skipped: grab('skipped'), todo: grab('todo') };
}

export async function runAgent(input = {}) {
  if (typeof input.code === 'string') {
    const audit = auditTestSource(input.code, input.file || 'inline.test.mjs');
    const result = { status: 'completed', audit };
    if (input.fix) {
      const fix = autofixTestSource(input.code);
      result.fix = { ...fix, verification: verifyFix(audit.findings, auditTestSource(fix.fixedSource).findings, fix.applied) };
    }
    return result;
  }
  const rootDir = path.resolve(input.targetDir || process.cwd());
  const tests = discoverTests(rootDir);
  if (tests.length === 0) return { status: 'completed', testFiles: 0, passed: false, output: 'No test files found.' };
  const audit = auditTestFiles(tests);
  const fixFor = () => {
    if (!input.fix) return undefined;
    return aggregateFixes(tests.map((file) => {
      const content = fs.readFileSync(file, 'utf8');
      const fileAudit = auditTestSource(content, file);
      const fix = autofixTestSource(content);
      return { file, fix, verification: verifyFix(fileAudit.findings, auditTestSource(fix.fixedSource, file).findings, fix.applied) };
    }).filter((e) => e.fix.applied.length || e.fix.refused.length));
  };
  if (input.dryRun) return { status: 'completed', testFiles: tests.length, files: tests, audit, ...(input.fix ? { fix: fixFor() } : {}) };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, ['--test', ...tests], { cwd: rootDir, timeout: 30000 });
    const output = (stdout + '\n' + stderr).trim();
    return { status: 'completed', testFiles: tests.length, passed: true, audit, counts: parseTestOutput(output), output, ...(input.fix ? { fix: fixFor() } : {}) };
  } catch (err) {
    const output = String(err.stdout || err.message);
    return { status: 'failed', testFiles: tests.length, passed: false, audit, counts: parseTestOutput(output), output };
  }
}
