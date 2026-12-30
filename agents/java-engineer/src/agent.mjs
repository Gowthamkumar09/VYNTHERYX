import { loadManifest } from '../../_shared/validate-manifest.mjs';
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
  const details = [];
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of JAVA_RULES) {
      if (r.re.test(line)) details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message });
    }
  });
  // Empty catch spanning lines: `catch (E e) {\n}`.
  for (const m of src.matchAll(/catch\s*\([^)]*\)\s*\{\s*\}/g)) {
    const line = src.slice(0, m.index).split(/\r?\n/).length;
    if (!details.some((d) => d.rule === 'empty-catch' && d.line === line)) {
      details.push({ rule: 'empty-catch', severity: 'high', line, message: 'Empty catch block silently swallows the exception; handle or log it.' });
    }
  }
  if (expectedClass && !new RegExp('class\\s+' + expectedClass + '\\b').test(src)) {
    details.push({ rule: 'expected-class', severity: 'medium', line: 1, message: `Expected class declaration for ${expectedClass}` });
  }
  const issues = details.map((d) => d.message);
  return { ok: issues.length === 0, idle: false, issues, details };
}

export async function runAgent(input = {}) {
  const code = input.code || '';
  const audit = auditJavaSource(code, input.expectedClass);
  return { status: audit.idle ? 'idle' : 'completed', audit };
}
