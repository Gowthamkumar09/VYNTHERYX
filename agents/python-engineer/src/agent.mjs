import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

const PY_RULES = [
  { rule: 'eval-exec', severity: 'high', re: /\beval\s*\(|\bexec\s*\(/, message: 'Avoid dynamic eval()/exec() on untrusted strings.' },
  { rule: 'pickle-load', severity: 'high', re: /pickle\.loads?\s*\(/, message: 'Avoid unsafe pickle deserialization; prefer json.' },
  { rule: 'bare-except', severity: 'medium', re: /^\s*except\s*:/, message: 'Bare except: swallows KeyboardInterrupt/SystemExit too; catch a specific exception.' },
  { rule: 'mutable-default', severity: 'medium', re: /def\s+\w+\s*\([^)]*=\s*(\[\s*\]|\{\s*\}|set\s*\(\s*\))/, message: 'Mutable default argument is shared across calls; default to None and create inside.' },
  { rule: 'shell-true', severity: 'high', re: /shell\s*=\s*True|os\.system\s*\(/, message: 'shell=True/os.system invites command injection; pass an argument list to subprocess.' },
  { rule: 'tls-verify-false', severity: 'high', re: /verify\s*=\s*False/, message: 'TLS verification disabled (verify=False); fix the certificate instead.' },
  { rule: 'wildcard-import', severity: 'low', re: /^\s*from\s+[\w.]+\s+import\s+\*/, message: 'Wildcard import pollutes the namespace and hides where names come from.' },
  { rule: 'yaml-unsafe-load', severity: 'high', re: /yaml\.load\s*\((?![^)]*SafeLoader)/, message: 'yaml.load without SafeLoader can construct arbitrary objects; use yaml.safe_load.' },
];

/**
 * Line-oriented static audit (not a full AST): each finding carries rule,
 * severity and 1-based line. `findings` keeps the original message strings;
 * `details` is the structured form. A missing __main__ guard is an advisory,
 * not a failure — library/test modules legitimately omit it.
 */
export function auditPythonCode(code) {
  const src = String(code ?? '');
  const details = [];
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    const codeOnly = line.replace(/#.*$/, '');
    for (const r of PY_RULES) {
      if (r.re.test(codeOnly)) {
        details.push({ rule: r.rule, severity: r.severity, line: i + 1, message: r.message });
      }
    }
    if (/^\s*except\b[^:]*:\s*pass\s*$/.test(codeOnly)
      || (/^\s*except\b/.test(codeOnly) && /^\s*pass\s*$/.test((lines[i + 1] || '').replace(/#.*$/, '')))) {
      details.push({
        rule: 'swallowed-exception', severity: 'medium', line: i + 1,
        message: 'Exception silently swallowed with pass; log it or handle it.',
      });
    }
  });
  const findings = details.map((d) => d.message);
  const hasTests = /import\s+unittest|def\s+test_/.test(src);
  const hasMainGuard = /if\s+__name__\s*==\s*['"]__main__['"]/.test(src);
  const advisories = [];
  if (src.trim() && !hasMainGuard && /^\s*(def|class)\s+\w+/m.test(src)
    && lines.some((l) => /^[A-Za-z_][\w.]*\s*\(/.test(l))) {
    advisories.push('Top-level calls run on import; guard them with if __name__ == "__main__":.');
  }
  return { ok: findings.length === 0, findings, details, advisories, hasTests, hasMainGuard };
}

const COMPILE_CHECK = [
  'import ast, json, sys',
  'bad = []',
  'for f in sys.argv[1:]:',
  '    try:',
  '        ast.parse(open(f, encoding="utf-8").read(), filename=f)',
  '    except Exception as e:',
  '        bad.append({"file": f, "error": str(e)[:300]})',
  'print(json.dumps(bad))',
].join('\n');

/** Audit + compile-check many real files in one interpreter run.
 *  ast.parse (not py_compile) so no __pycache__ is written into the repo. */
export async function auditPythonFiles(files = []) {
  const existing = files.filter((f) => typeof f === 'string' && fs.existsSync(f));
  const perFile = existing.map((file) => ({ file, audit: auditPythonCode(fs.readFileSync(file, 'utf8')) }));
  const findingCount = perFile.reduce((n, r) => n + r.audit.details.length, 0);
  const byRule = {};
  for (const r of perFile) for (const d of r.audit.details) byRule[d.rule] = (byRule[d.rule] || 0) + 1;
  let compileFailures = null;
  let interpreter = null;
  let lastErr;
  for (const candidate of ['python3', 'python']) {
    try {
      const { stdout } = await execFileAsync(
        candidate, ['-c', COMPILE_CHECK, ...existing], { timeout: 30000 },
      );
      compileFailures = JSON.parse(stdout.trim() || '[]');
      interpreter = candidate;
      break;
    } catch (err) {
      lastErr = err;
      if (err.code !== 'ENOENT') break;
    }
  }
  return {
    filesScanned: existing.length,
    missingFiles: files.length - existing.length,
    findingCount,
    byRule,
    compileFailures,
    interpreter,
    compileError: compileFailures === null ? String(lastErr?.message || 'no python interpreter') : null,
    filesWithFindings: perFile.filter((r) => r.audit.details.length)
      .map((r) => ({ file: r.file, details: r.audit.details.slice(0, 10) })),
  };
}

export async function runAgent(input = {}) {
  if (Array.isArray(input.files) && input.files.length) {
    const scan = await auditPythonFiles(input.files);
    const failed = scan.compileFailures === null || scan.compileFailures.length > 0;
    return { status: failed ? 'failed' : 'completed', scan };
  }
  if (input.file && fs.existsSync(input.file)) {
    const audit = auditPythonCode(fs.readFileSync(input.file, 'utf8'));
    let lastErr;
    for (const interpreter of ['python3', 'python']) {
      try {
        await execFileAsync(interpreter, ['-m', 'py_compile', input.file], { timeout: 15000 });
        return { status: 'completed', audit, compiled: true, interpreter };
      } catch (err) {
        lastErr = err;
        if (err.code !== 'ENOENT') break; // real compile error, not missing binary
      }
    }
    return { status: 'failed', audit, compiled: false, error: lastErr.stderr || lastErr.message };
  }
  return { status: 'completed', audit: auditPythonCode(input.code || '') };
}
