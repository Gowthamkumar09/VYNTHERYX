import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { stripCLike, findEmptyKeywordBlocks, extractFunctions } from '../../_shared/c-like.mjs';
import { autofixJavaSource, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const JAVA_RULES = [
  { rule: 'runtime-exec', severity: 'high', re: /Runtime\.getRuntime\(\)\.exec/, message: 'Prefer ProcessBuilder with explicit arguments over Runtime.exec.' },
  { rule: 'system-out', severity: 'low', re: /System\.(out|err)\.print/, message: 'System.out/err printing in production code; use a logger with levels.' },
  { rule: 'print-stack-trace', severity: 'medium', re: /\.printStackTrace\s*\(/, message: 'printStackTrace() bypasses logging; log the exception with context instead.' },
  { rule: 'empty-catch', severity: 'high', re: /catch\s*\([^)]*\)\s*\{\s*\}/, message: 'Empty catch block silently swallows the exception; handle or log it.' },
  { rule: 'catch-throwable', severity: 'medium', re: /catch\s*\(\s*(Throwable|Exception)\s+\w+\s*\)/, message: 'Catching broad Exception/Throwable hides bugs; catch the specific exception type.' },
  { rule: 'string-concat-sql', severity: 'high', re: /(executeQuery|executeUpdate|prepareStatement)\s*\([^)]*\+/, message: 'SQL built by string concatenation; use PreparedStatement placeholders.' },
  { rule: 'raw-type', severity: 'low', re: /\b(List|Map|Set|ArrayList|HashMap|HashSet)\s+\w+\s*=/, message: 'Raw generic type (no <...>) loses compile-time type safety.' },
  { rule: 'thread-sleep-in-loop-hint', severity: 'low', re: /Thread\.sleep\s*\(/, message: 'Thread.sleep() blocks the thread; prefer scheduled executors/waits with conditions.' },
];

/**
 * Static Java audit with structured details (rule/severity/line) alongside
 * the original issue strings. Empty input is honest idle, not "ok".
 */
export function auditJavaSource(code, expectedClass) {
  const src = String(code ?? '');
  if (!src.trim()) {
    return { ok: true, idle: true, note: 'No Java code supplied; nothing audited.', issues: [], details: [] };
  }
  // Structural pass: rules run on lexer-stripped code (strings/comments
  // blanked, lines preserved) so System.out inside a comment/string is not
  // a finding; empty catch is brace-matched, not regex-shaped.
  const stripped = stripCLike(src);
  const details = [];
  const lines = stripped.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of JAVA_RULES) {
      if (r.rule === 'empty-catch') continue; // structural below
      if (r.re.test(line)) details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message, via: 'structural' });
    }
  });
  for (const hit of findEmptyKeywordBlocks(stripped, 'catch')) {
    details.push({ rule: 'empty-catch', severity: 'high', line: hit.line, message: 'Empty catch block silently swallows the exception; handle or log it.', via: 'structural' });
  }
  const methods = extractFunctions(stripped).map((f) => f.name);
  if (expectedClass && !new RegExp('class\\s+' + expectedClass + '\\b').test(stripped)) {
    details.push({ rule: 'expected-class', severity: 'medium', line: 1, message: `Expected class declaration for ${expectedClass}` });
  }
  const issues = details.map((d) => d.message);
  details.sort((a, b) => a.line - b.line);
  return { ok: issues.length === 0, idle: false, issues: details.map((d) => d.message), details, methods, analysis: 'structural-tokenizer' };
}

export async function runAgent(input = {}) {
  const code = input.code || '';
  const audit = auditJavaSource(code, input.expectedClass);
  const result = { status: audit.idle ? 'idle' : 'completed', audit };
  if (input.fix && code) {
    const fix = autofixJavaSource(code);
    result.fix = { ...fix, verification: verifyFix(audit.details, auditJavaSource(fix.fixedSource, input.expectedClass).details, fix.applied) };
  }
  return result;
}
