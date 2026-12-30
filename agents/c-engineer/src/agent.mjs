import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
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
  { rule: 'system-call', severity: 'medium', re: /\bsystem\s*\(/, message: 'system() runs a shell command — prefer exec-family calls with explicit arguments' },
];

/**
 * Static C audit with structured details (rule/severity/line) alongside the
 * original hazard strings. Empty input is honest idle, not "safe".
 */
export function auditCSource(code) {
  const src = String(code ?? '');
  const hasMain = /int\s+main\s*\(/.test(src);
  if (!src.trim()) {
    return { safe: true, idle: true, note: 'No C code supplied; nothing audited.', hazards: [], details: [], hasMain };
  }
  const details = [];
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of C_RULES) {
      if (r.re.test(line)) details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message });
    }
  });
  const allocs = (src.match(/\b(malloc|calloc|realloc|strdup)\s*\(/g) || []).length;
  const frees = (src.match(/\bfree\s*\(/g) || []).length;
  if (allocs > 0 && frees === 0) {
    details.push({
      rule: 'alloc-without-free', severity: 'medium',
      line: lines.findIndex((l) => /\b(malloc|calloc|realloc|strdup)\s*\(/.test(l)) + 1,
      message: `${allocs} allocation(s) (malloc/calloc/realloc/strdup) with no free() — leak risk; check ownership.`,
    });
  }
  if (/\bmalloc\s*\(/.test(src) && !/==\s*NULL|!=\s*NULL|if\s*\(\s*!/.test(src)) {
    details.push({
      rule: 'malloc-unchecked', severity: 'medium',
      line: lines.findIndex((l) => /\bmalloc\s*\(/.test(l)) + 1,
      message: 'malloc() result never checked against NULL before use.',
    });
  }
  const hazards = details.map((d) => d.message);
  return { safe: hazards.length === 0, idle: false, hazards, details, hasMain };
}

export async function runAgent(input = {}) {
  if (input.sourceFile) validateSourceFilename(input.sourceFile);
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
  return { status: audit.idle ? 'idle' : 'completed', audit };
}
