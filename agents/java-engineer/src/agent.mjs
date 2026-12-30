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
  // Needs the string literal, so this rule runs on comment-stripped code.
  { rule: 'string-reference-equality', severity: 'high', raw: true, re: /\b\w+\s*(?:==|!=)\s*"|"\s*(?:==|!=)\s*\w+/, message: 'String compared with ==/!= compares references, not contents; use .equals() (or Objects.equals).' },
  { rule: 'static-simple-date-format', severity: 'medium', re: /\bstatic\b[^;=\n]*\bSimpleDateFormat\b/, message: 'static SimpleDateFormat is not thread-safe; use DateTimeFormatter or a ThreadLocal.' },
  { rule: 'interrupted-not-restored', severity: 'medium', re: /catch\s*\(\s*InterruptedException\s+\w+\s*\)/, message: 'InterruptedException caught without restoring the interrupt flag; call Thread.currentThread().interrupt() or rethrow.', wholeFileAbsent: /Thread\.currentThread\(\)\.interrupt\s*\(/ },
  { rule: 'resource-not-closed', severity: 'medium', re: /=\s*new\s+(?:FileInputStream|FileOutputStream|BufferedReader|BufferedWriter|Socket|Connection)\s*\(/, message: 'Resource opened outside try-with-resources and never closed in this file; use try-with-resources.', wholeFileAbsent: /\.close\s*\(\s*\)/ },
  { rule: 'equals-without-hashcode', severity: 'medium', re: /public\s+boolean\s+equals\s*\(/, message: 'equals() overridden — verify hashCode() is overridden too, or hash collections will misbehave.', wholeFileAbsent: /public\s+int\s+hashCode\s*\(/ },
  { rule: 'bigdecimal-double', severity: 'high', raw: true, re: /new\s+BigDecimal\s*\(\s*\d+\.\d+\s*\)|new\s+BigDecimal\s*\(\s*[A-Za-z_]\w*\s*\)/, message: 'new BigDecimal(double) captures binary floating-point error; use new BigDecimal("...") or BigDecimal.valueOf().' },
  { rule: 'optional-get-unchecked', severity: 'medium', re: /\b\w+\.get\s*\(\s*\)/, message: 'Optional.get() without isPresent/orElse throws NoSuchElementException when empty; use orElse/orElseThrow with intent.', wholeFileAbsent: /\.isPresent\s*\(|\.orElse|\.ifPresent\s*\(/ },
  { rule: 'catch-return-null', severity: 'medium', re: /catch\s*\([^)]*\)\s*\{\s*return\s+null\s*;/, message: 'Catch-and-return-null hides the failure and pushes NPEs to callers; rethrow or return Optional.' },
  { rule: 'parseint-unguarded', severity: 'medium', re: /Integer\.parseInt\s*\(/, message: 'Integer.parseInt on external input without try/catch throws NumberFormatException uncaught; validate or catch.', wholeFileAbsent: /\btry\s*\{/ },
  { rule: 'redundant-string-constructor', severity: 'low', re: /new\s+String\s*\(/, message: 'new String(...) always allocates a copy; use the literal/value directly.' },
  { rule: 'public-mutable-static', severity: 'medium', re: /public\s+static\s+(?!final\b|void\b)[A-Za-z]/, message: 'public static non-final field is global mutable state anyone can rewrite; make it final or private with accessors.' },
  { rule: 'static-mutable-collection', severity: 'high', re: /\bstatic\s+(?:HashMap|ArrayList|HashSet)\b/, message: 'static mutable collection shared across threads without synchronisation; use ConcurrentHashMap or confine it.' },
  { rule: 'insecure-random', severity: 'high', re: /new\s+Random\s*\(/, message: 'java.util.Random is predictable; use SecureRandom for tokens/ids.' },
  { rule: 'equals-null', severity: 'medium', re: /\.equals\s*\(\s*null\s*\)/, message: 'x.equals(null) is always false and NPEs when x is null; use x == null.' },
  { rule: 'unimplemented-stub', severity: 'high', re: /throw\s+new\s+UnsupportedOperationException/, message: 'UnsupportedOperationException stub shipped in production path; implement it or remove the API.' },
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
  const commentStripped = stripCLike(src, { strings: false });
  const details = [];
  const lines = stripped.split(/\r?\n/);
  const rawLines = commentStripped.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of JAVA_RULES) {
      if (r.rule === 'empty-catch') continue; // structural below
      if (r.wholeFileAbsent && r.wholeFileAbsent.test(stripped)) continue;
      const hay = r.raw ? rawLines[i] : line;
      if (r.re.test(hay)) details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message, via: 'structural' });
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
