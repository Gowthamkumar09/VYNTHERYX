import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixPython, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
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
  { rule: 'open-without-with', severity: 'medium', re: /=\s*open\s*\(/, message: 'open() assigned without a with block leaks the handle on exceptions; use with open(...) as f.' },
  { rule: 'requests-no-timeout', severity: 'medium', re: /\brequests\.(?:get|post|put|patch|delete|head|request)\s*\((?![^)]*timeout\s*=)/, message: 'requests call without timeout can hang forever; pass timeout=(connect, read).' },
  { rule: 'naive-utcnow', severity: 'medium', re: /\bdatetime\.utcnow\s*\(|\butcnow\s*\(/, message: 'datetime.utcnow() returns a naive timestamp (deprecated); use datetime.now(timezone.utc).' },
  { rule: 'subprocess-no-timeout', severity: 'medium', re: /\bsubprocess\.(?:run|call|check_output|check_call)\s*\((?![^)]*timeout\s*=)/, message: 'subprocess call without timeout can hang forever on a stuck child; pass timeout=.' },
  { rule: 'generic-exception', severity: 'low', re: /\braise\s+Exception\s*\(/, message: 'Raising bare Exception hides the failure type; raise a specific exception (ValueError/TypeError/...).' },
  { rule: 'money-as-float', severity: 'high', re: /\b(?:price|amount|balance|total)\s*=\s*float\s*\(/, message: 'Money as float accumulates binary rounding error; use Decimal for currency.' },
  { rule: 'range-len-loop', severity: 'low', re: /for\s+\w+\s+in\s+range\s*\(\s*len\s*\(/, message: 'for i in range(len(x)) is unpythonic and error-prone; iterate directly or use enumerate().' },
  { rule: 'mutable-class-attribute', severity: 'medium', re: /^ {4}\w+\s*=\s*(?:\[\s*\]|\{\s*\})\s*$/, message: 'Mutable class attribute is shared by every instance; initialise it in __init__.' },
  { rule: 'global-statement', severity: 'medium', re: /^\s*global\s+\w/, message: 'global mutation hides state flow and breaks reentrancy; pass/return values or use a class.' },
  { rule: 'chmod-777', severity: 'high', re: /chmod\s*\([^)]*0o777/, message: 'chmod 0o777 makes the file world-writable; grant the minimum mode (0o600/0o644).' },
  { rule: 'len-comparison-zero', severity: 'low', re: /\blen\s*\([^)]*\)\s*==\s*0/, message: 'len(x) == 0 is indirect; use truthiness (if not x) per PEP 8.' },
  { rule: 'print-statement', severity: 'low', re: /^\s*print\s*\(/, message: 'print() in production code has no levels/destination control; use logging.' },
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
  let asyncIndent = null;
  lines.forEach((line, i) => {
    const indent = (line.match(/^\s*/) || [''])[0].length;
    if (/^\s*async\s+def\s+/.test(line)) asyncIndent = indent;
    else if (asyncIndent !== null && line.trim() && indent <= asyncIndent && !/^\s*(async\s+)?def\s+/.test(line)) asyncIndent = null;
    if (asyncIndent !== null && indent > asyncIndent && /\b(time\.sleep|requests\.(?:get|post|put|patch|delete|head|request))\s*\(/.test(line.replace(/#.*$/, ''))) {
      details.push({ rule: 'blocking-call-in-async', severity: 'high', line: i + 1, message: 'Blocking call inside async def stalls the event loop; use asyncio.sleep / an async client / run_in_executor.' });
    }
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


// Real AST audit via Python's own `ast` module: rules match AST nodes, so
// `eval(` inside a string/comment is not a finding, `obj.eval()` is not the
// builtin, and mutable defaults / bare excepts are structural facts, not
// line shapes. One interpreter run audits every file and also reports
// syntax (compile) failures. The regex auditPythonCode remains as the
// synchronous fallback when no interpreter exists, labelled via `ast:false`.
const AST_AUDIT = [
  'import ast, json, sys',
  'RULES = {',
  ' "eval-exec": ("high", "Avoid dynamic eval()/exec() on untrusted strings."),',
  ' "pickle-load": ("high", "Avoid unsafe pickle deserialization; prefer json."),',
  ' "bare-except": ("medium", "Bare except: swallows KeyboardInterrupt/SystemExit too; catch a specific exception."),',
  ' "swallowed-exception": ("medium", "Exception silently swallowed with pass; log it or handle it."),',
  ' "mutable-default": ("medium", "Mutable default argument is shared across calls; default to None and create inside."),',
  ' "shell-true": ("high", "shell=True/os.system invites command injection; pass an argument list to subprocess."),',
  ' "tls-verify-false": ("high", "TLS verification disabled (verify=False); fix the certificate instead."),',
  ' "wildcard-import": ("low", "Wildcard import pollutes the namespace and hides where names come from."),',
  ' "yaml-unsafe-load": ("high", "yaml.load without SafeLoader can construct arbitrary objects; use yaml.safe_load."),',
  ' "assert-used": ("low", "assert is stripped under python -O; do not use it for runtime validation."),',
  ' "blocking-call-in-async": ("high", "Blocking call inside async def stalls the event loop; use asyncio.sleep / an async client / run_in_executor."),',
  ' "open-without-with": ("medium", "open() assigned without a with block leaks the handle on exceptions; use with open(...) as f."),',
  ' "requests-no-timeout": ("medium", "requests call without timeout can hang forever; pass timeout=(connect, read)."),',
  ' "naive-utcnow": ("medium", "datetime.utcnow() returns a naive timestamp (deprecated); use datetime.now(timezone.utc)."),',
  ' "subprocess-no-timeout": ("medium", "subprocess call without timeout can hang forever on a stuck child; pass timeout=."),',
  '}',
  'def dotted(node):',
  '    parts = []',
  '    while isinstance(node, ast.Attribute):',
  '        parts.append(node.attr); node = node.value',
  '    if isinstance(node, ast.Name): parts.append(node.id)',
  '    return ".".join(reversed(parts))',
  'def audit(tree):',
  '    out = []',
  '    def add(rule, line):',
  '        sev, msg = RULES[rule]',
  '        out.append({"rule": rule, "severity": sev, "line": line, "message": msg, "via": "ast"})',
  '    with_calls = {id(item.context_expr) for n in ast.walk(tree) if isinstance(n, ast.With) for item in n.items}',
  '    for fn in ast.walk(tree):',
  '        if isinstance(fn, ast.AsyncFunctionDef):',
  '            for n in ast.walk(fn):',
  '                if isinstance(n, ast.Call) and dotted(n.func) in ("time.sleep",) or (isinstance(n, ast.Call) and dotted(n.func).split(".")[0] == "requests"):',
  '                    add("blocking-call-in-async", n.lineno)',
  '    for node in ast.walk(tree):',
  '        if isinstance(node, ast.Call):',
  '            name = dotted(node.func)',
  '            if name in ("eval", "exec"): add("eval-exec", node.lineno)',
  '            if name == "open" and id(node) not in with_calls: add("open-without-with", node.lineno)',
  '            elif name in ("pickle.load", "pickle.loads"): add("pickle-load", node.lineno)',
  '            elif name == "os.system": add("shell-true", node.lineno)',
  '            elif name == "yaml.load":',
  '                kw = {k.arg for k in node.keywords}',
  '                args = [dotted(a) for a in node.args]',
  '                if "Loader" not in kw and not any("SafeLoader" in a for a in args): add("yaml-unsafe-load", node.lineno)',
  '            if name.split(".")[0] == "requests" and name.split(".")[-1] in ("get","post","put","patch","delete","head","request"):',
  '                if "timeout" not in {k.arg for k in node.keywords}: add("requests-no-timeout", node.lineno)',
  '            if name in ("datetime.utcnow", "utcnow"): add("naive-utcnow", node.lineno)',
  '            if name.split(".")[0] == "subprocess" and name.split(".")[-1] in ("run","call","check_output","check_call"):',
  '                if "timeout" not in {k.arg for k in node.keywords}: add("subprocess-no-timeout", node.lineno)',
  '            for k in node.keywords:',
  '                if k.arg == "shell" and isinstance(k.value, ast.Constant) and k.value.value is True: add("shell-true", node.lineno)',
  '                if k.arg == "verify" and isinstance(k.value, ast.Constant) and k.value.value is False: add("tls-verify-false", node.lineno)',
  '        elif isinstance(node, ast.ExceptHandler):',
  '            if node.type is None: add("bare-except", node.lineno)',
  '            if len(node.body) == 1 and isinstance(node.body[0], ast.Pass): add("swallowed-exception", node.lineno)',
  '        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):',
  '            for d in list(node.args.defaults) + [x for x in node.args.kw_defaults if x]:',
  '                if isinstance(d, (ast.List, ast.Dict, ast.Set)) or (isinstance(d, ast.Call) and dotted(d.func) in ("list", "dict", "set")):',
  '                    add("mutable-default", d.lineno)',
  '        elif isinstance(node, ast.ImportFrom):',
  '            if any(a.name == "*" for a in node.names): add("wildcard-import", node.lineno)',
  '        elif isinstance(node, ast.Assert):',
  '            add("assert-used", node.lineno)',
  '    return sorted(out, key=lambda d: d["line"])',
  'results = []',
  'for f in sys.argv[1:]:',
  '    try:',
  '        tree = ast.parse(open(f, encoding="utf-8").read(), filename=f)',
  '        results.append({"file": f, "error": None, "details": audit(tree)})',
  '    except Exception as e:',
  '        results.append({"file": f, "error": str(e)[:300], "details": []})',
  'print(json.dumps(results))',
].join('\n');

async function runAstAudit(files) {
  let lastErr;
  for (const candidate of ['python3', 'python']) {
    try {
      const { stdout } = await execFileAsync(candidate, ['-c', AST_AUDIT, ...files], { timeout: 30000 });
      return { interpreter: candidate, results: JSON.parse(stdout.trim() || '[]') };
    } catch (err) {
      lastErr = err;
      if (err.code !== 'ENOENT') break;
    }
  }
  return { interpreter: null, results: null, error: String(lastErr?.message || 'no python interpreter') };
}

/** AST audit of inline code (temp file, removed after). Falls back to the
 *  regex audit with ast:false when no interpreter is available. */
export async function auditPythonCodeAst(code) {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const dir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'py-ast-'));
  const file = pathMod.join(dir, 'inline.py');
  try {
    fsMod.writeFileSync(file, String(code ?? ''));
    const { interpreter, results } = await runAstAudit([file]);
    if (!results) return { ...auditPythonCode(code), ast: false, interpreter: null };
    const [only] = results;
    const base = auditPythonCode(code);
    // Pattern rules (rounds 9-16) supplement the AST rules: merge regex
    // details the AST did not already report (same rule+line), labelled.
    const seen = new Set(only.details.map((d) => `${d.rule}:${d.line}`));
    const astRules = new Set(['eval-exec', 'pickle-load', 'bare-except', 'swallowed-exception',
      'mutable-default', 'shell-true', 'tls-verify-false', 'wildcard-import', 'yaml-unsafe-load',
      'assert-used', 'blocking-call-in-async', 'open-without-with', 'requests-no-timeout',
      'naive-utcnow', 'subprocess-no-timeout']);
    const merged = [...only.details,
      ...base.details.filter((d) => !astRules.has(d.rule) && !seen.has(`${d.rule}:${d.line}`))
        .map((d) => ({ ...d, via: 'pattern' }))].sort((a, b) => a.line - b.line);
    return {
      ok: merged.length === 0 && !only.error,
      findings: merged.map((d) => d.message),
      details: merged,
      advisories: base.advisories,
      hasTests: base.hasTests,
      hasMainGuard: base.hasMainGuard,
      syntaxError: only.error,
      ast: true,
      interpreter,
    };
  } finally {
    fsMod.rmSync(dir, { recursive: true, force: true });
  }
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
 *  AST rules (via python `ast`) when an interpreter exists; regex fallback
 *  labelled ast:false otherwise. ast.parse writes no __pycache__. */
export async function auditPythonFiles(files = []) {
  const existing = files.filter((f) => typeof f === 'string' && fs.existsSync(f));
  const { interpreter, results, error } = existing.length
    ? await runAstAudit(existing)
    : { interpreter: null, results: [], error: null };
  let perFile;
  let compileFailures;
  if (results) {
    perFile = results.map((r) => ({ file: r.file, audit: { details: r.details } }));
    compileFailures = results.filter((r) => r.error).map((r) => ({ file: r.file, error: r.error }));
  } else {
    perFile = existing.map((file) => ({ file, audit: auditPythonCode(fs.readFileSync(file, 'utf8')) }));
    compileFailures = null;
  }
  const findingCount = perFile.reduce((n, r) => n + r.audit.details.length, 0);
  const byRule = {};
  for (const r of perFile) for (const d of r.audit.details) byRule[d.rule] = (byRule[d.rule] || 0) + 1;
  return {
    filesScanned: existing.length,
    missingFiles: files.length - existing.length,
    findingCount,
    byRule,
    ast: Boolean(results),
    compileFailures,
    interpreter,
    compileError: compileFailures === null ? (error || 'no python interpreter') : null,
    filesWithFindings: perFile.filter((r) => r.audit.details.length)
      .map((r) => ({ file: r.file, details: r.audit.details.slice(0, 10) })),
  };
}

export async function runAgent(input = {}) {
  if (Array.isArray(input.files) && input.files.length) {
    const scan = await auditPythonFiles(input.files);
    const failed = scan.compileFailures === null || scan.compileFailures.length > 0;
    const result = { status: failed ? 'failed' : 'completed', scan };
    if (input.fix) {
      const entries = [];
      for (const f of scan.filesWithFindings) {
        if (!fs.existsSync(f.file)) continue;
        const fix = autofixPython(fs.readFileSync(f.file, 'utf8'));
        const reaudit = await auditPythonCodeAst(fix.fixedSource);
        entries.push({ file: f.file, fix, verification: verifyFix(f.details, reaudit.details, fix.applied, !reaudit.syntaxError) });
      }
      result.fix = aggregateFixes(entries);
    }
    return result;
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
  const audit = await auditPythonCodeAst(input.code || '');
  const result = { status: audit.syntaxError ? 'failed' : 'completed', audit };
  if (input.fix && input.code) {
    const fix = autofixPython(input.code);
    const reaudit = await auditPythonCodeAst(fix.fixedSource);
    result.fix = { ...fix, verification: verifyFix(
      audit.details, reaudit.details, fix.applied, !reaudit.syntaxError) };
  }
  return result;
}
