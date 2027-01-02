import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { stripCLike, extractFunctions } from '../../_shared/c-like.mjs';
import { autofixCSource, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

// #14: strict filename allowlist — no traversal, shell metacharacters,
// whitespace, or leading dash (option injection). Compilation always uses
// execFile with an argument array, never a shell string.
export function validateSourceFilename(file) {
  if (typeof file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*\.(c|h)$/.test(file)
      || file.includes('..') || file.includes('//') || file.startsWith('/')) {
    throw new Error(`Invalid C source filename: ${JSON.stringify(file)}`);
  }
  return file;
}

const C_RULES = [
  { rule: 'gets', severity: 'critical', re: /\bgets\s*\(/, message: 'Unsafe gets() call — use fgets()' },
  { rule: 'strcpy', severity: 'high', re: /\bstrcpy\s*\(/, message: 'Unbounded strcpy() call — use strncpy/snprintf' },
  { rule: 'strcat', severity: 'high', re: /\bstrcat\s*\(/, message: 'Unbounded strcat() call — use strncat/snprintf with remaining size' },
  { rule: 'sprintf', severity: 'high', re: /\bsprintf\s*\(/, message: 'Unbounded sprintf() call — use snprintf()' },
  { rule: 'scanf-unbounded', severity: 'high', re: /\bscanf\s*\(\s*"[^"]*%s/, message: 'scanf("%s") without a field width can overflow the buffer — use %Ns or fgets()' },
  { rule: 'realloc-self-assign', severity: 'high', re: /\b(\w+)\s*=\s*realloc\s*\(\s*\1\s*,/, message: 'p = realloc(p, ...) leaks the original block when realloc fails (returns NULL); assign to a temporary and check.' },
  { rule: 'system-call', severity: 'medium', re: /\bsystem\s*\(/, message: 'system() runs a shell command — prefer exec-family calls with explicit arguments' },
  { rule: 'format-string', severity: 'critical', re: /\b(?:printf|fprintf|sprintf|snprintf)\s*\(\s*(?:[A-Za-z_]\w*\s*,\s*)?[A-Za-z_]\w*\s*\)/, message: 'printf(userInput) format-string vulnerability: %n/%s in input reads/writes memory; use printf("%s", input).' },
  { rule: 'atoi-unchecked', severity: 'medium', re: /\batoi\s*\(/, message: 'atoi() cannot report parse failure (returns 0); use strtol with endptr/errno checks.' },
  { rule: 'weak-rand', severity: 'high', re: /\brand\s*\(\s*\)/, message: 'rand() is predictable and often unseeded; use a CSPRNG (getrandom/arc4random) for anything security-relevant.' },
  { rule: 'strlen-in-loop', severity: 'medium', re: /for\s*\([^;]*;[^;]*\bstrlen\s*\(/, message: 'strlen() in the loop condition rescans the string every iteration (O(n^2)); hoist the length.' },
  { rule: 'void-main', severity: 'medium', re: /\bvoid\s+main\s*\(/, message: 'void main() is non-standard; hosted C requires int main(void) so the exit status is defined.' },
  { rule: 'static-buffer', severity: 'medium', re: /\bstatic\s+char\s+\w+\s*\[/, message: 'static char buffer is shared across calls/threads and overwritten by the next call; use caller-provided storage.' },
  { rule: 'mktemp-race', severity: 'high', re: /\bmktemp\s*\(/, message: 'mktemp() is a race (name predicted, symlink attack); use mkstemp() which creates the file atomically.' },
  { rule: 'signed-unsigned-compare', severity: 'medium', re: /\bint\s+\w+\s*=\s*0\s*;\s*\w+\s*<\s*strlen\s*\(/, message: 'int compared against strlen() (size_t) mixes signed/unsigned; use size_t for the index.' },
  { rule: 'assert-in-production', severity: 'medium', re: /\bassert\s*\(/, message: 'assert() vanishes under NDEBUG and aborts in debug; validate inputs with real error handling.' },
];

/**
 * Static C audit with structured details (rule/severity/line) alongside the
 * original hazard strings. Empty input is honest idle, not "safe".
 */
export function auditCSource(code) {
  const src = String(code ?? '');
  const hasMain = /int\s+main\s*\(/.test(stripCLike(src));
  if (!src.trim()) {
    return { safe: true, idle: true, note: 'No C code supplied; nothing audited.', hazards: [], details: [], hasMain };
  }
  // Structural pass on lexer-stripped code: strcpy( in a comment/string is
  // not a hazard. scanf %s needs the format literal, so that one rule runs
  // on comment-stripped (string-preserving) code. Alloc/free pairing is
  // per-function via brace matching, not whole-file counts: a free() in
  // another function no longer masks a leak here (returning the pointer is
  // the legitimate escape, and is recognised).
  const stripped = stripCLike(src);
  const commentStripped = stripCLike(src, { strings: false });
  const details = [];
  const lines = stripped.split(/\r?\n/);
  const rawLines = commentStripped.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of C_RULES) {
      const hay = r.rule === 'scanf-unbounded' ? rawLines[i] : line;
      if (r.re.test(hay)) details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message, via: 'structural' });
    }
  });
  const functions = extractFunctions(stripped);
  const scopes = functions.length
    ? functions.map((f) => ({ name: f.name, line: f.line, body: f.body }))
    : [{ name: '<file>', line: 1, body: stripped }];
  for (const scope of scopes) {
    const allocs = (scope.body.match(/\b(malloc|calloc|realloc|strdup)\s*\(/g) || []).length;
    const frees = (scope.body.match(/\bfree\s*\(/g) || []).length;
    const returnsPtr = /return\s+[A-Za-z_(]/.test(scope.body) && scope.name !== 'main';
    if (allocs > 0 && frees === 0 && !returnsPtr) {
      details.push({
        rule: 'alloc-without-free', severity: 'medium', line: scope.line, via: 'structural',
        message: `${allocs} allocation(s) in ${scope.name}() with no free() and no returned pointer — leak risk; check ownership.`,
      });
    }
    if (/\bmalloc\s*\(/.test(scope.body) && !/==\s*NULL|!=\s*NULL|if\s*\(\s*!/.test(scope.body)) {
      details.push({
        rule: 'malloc-unchecked', severity: 'medium', line: scope.line, via: 'structural',
        message: `malloc() result in ${scope.name}() never checked against NULL before use.`,
      });
    }
    // Sequential ownership scan within the function: after free(p), any
    // later use of p (deref, index, call argument) is use-after-free and a
    // second free(p) is a double-free — unless p is reassigned or nulled
    // in between, which is the legitimate reset.
    const freed = new Map();
    for (const stmt of scope.body.split(';')) {
      const freeM = stmt.match(/\bfree\s*\(\s*([A-Za-z_]\w*)\s*\)/);
      const assignM = stmt.match(/(?:^|[\s{(,])([A-Za-z_]\w*)\s*=(?!=)/);
      if (assignM && freed.has(assignM[1]) && !freeM) freed.delete(assignM[1]);
      if (freeM) {
        const name = freeM[1];
        if (freed.has(name)) {
          details.push({
            rule: 'double-free', severity: 'critical', line: scope.line, via: 'structural',
            message: `free(${name}) called twice in ${scope.name}() with no reassignment between — double-free corrupts the heap.`,
          });
        } else freed.set(name, true);
        continue;
      }
      for (const name of freed.keys()) {
        if (new RegExp(`(?:\\*\\s*${name}\\b|\\b${name}\\s*(?:\\[|->))`).test(stmt)) {
          details.push({
            rule: 'use-after-free', severity: 'critical', line: scope.line, via: 'structural',
            message: `${name} is dereferenced in ${scope.name}() after free(${name}) with no reassignment — use-after-free.`,
          });
          freed.delete(name); // report once per free
        }
      }
    }
  }
  const hazards = details.map((d) => d.message);
  details.sort((a, b) => a.line - b.line);
  return { safe: details.length === 0, idle: false, hazards: details.map((d) => d.message), details, hasMain, functions: extractFunctions(stripCLike(src)).map((f) => f.name), analysis: 'structural-tokenizer' };
}

export async function runAgent(input = {}) {
  if (input.sourceFile) validateSourceFilename(input.sourceFile);
  if (input.sourceFile && !fs.existsSync(input.sourceFile)) {
    return { status: 'failed', compiled: false, error: `C source file not found: ${input.sourceFile}`, audit: auditCSource('') };
  }
  if (input.sourceFile && fs.existsSync(input.sourceFile)) {
    const code = fs.readFileSync(input.sourceFile, 'utf8');
    const audit = auditCSource(code);
    if (input.compile) {
      try {
        await execFileAsync('gcc', ['-fsyntax-only', '-Wall', '--', input.sourceFile], { timeout: 15000, shell: false });
        return { status: 'completed', audit, compiled: true };
      } catch (err) {
        return { status: 'failed', audit, compiled: false, error: err.stderr || err.message };
      }
    }
    return { status: 'completed', audit };
  }
  const audit = auditCSource(input.code || '');
  const result = { status: audit.idle ? 'idle' : 'completed', audit };
  if (input.fix && input.code) {
    const fix = autofixCSource(input.code);
    result.fix = { ...fix, verification: verifyFix(audit.details, auditCSource(fix.fixedSource).details, fix.applied) };
  }
  return result;
}
