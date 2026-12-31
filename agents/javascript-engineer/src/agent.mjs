import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixJavaScript, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

// Pattern rules run per line on comment/string-stripped code (TODO/FIXME are
// the exception: they normally live in comments, so they scan the raw line).
// "unhandled-promise" is a heuristic, not a proof: a .then( chain with no
// .catch(/.finally( anywhere in the file, or a bare Promise/async call shape.
const PATTERN_RULES = [
  { rule: 'eval', severity: 'high', re: /\beval\s*\(/, message: 'eval() executes arbitrary strings; replace with a parser or explicit dispatch.' },
  { rule: 'new-function', severity: 'high', re: /\bnew\s+Function\s*\(/, message: 'new Function() is eval in disguise; avoid generating code from strings.' },
  { rule: 'var-declaration', severity: 'low', re: /(^|[;\s{])var\s+[A-Za-z_$]/, message: 'var is function-scoped and hoisted; prefer const/let.' },
  { rule: 'empty-catch', severity: 'medium', re: /\bcatch\s*(\([^)]*\))?\s*\{\s*\}/, message: 'Empty catch block silently swallows the exception; handle or log it.' },
  { rule: 'loose-equality', severity: 'low', re: /[^=!<>]==(?!=)|!=(?!=)/, message: 'Loose == / != coerces types unpredictably; use === / !==.' },
  { rule: 'console-log', severity: 'low', re: /\bconsole\.(log|debug)\s*\(/, message: 'console.log left in source; use a logger or remove before shipping.' },
  { rule: 'async-foreach', severity: 'high', re: /\.forEach\s*\(\s*async\b/, message: 'forEach(async ...) does not await callbacks; rejections are unhandled and completion is not signalled — use for...of or Promise.all(map(...)).' },
  { rule: 'async-promise-executor', severity: 'high', re: /\bnew\s+Promise\s*\(\s*async\b/, message: 'async Promise executor: a throw inside becomes an unhandled rejection and resolve/reject are lost; use an async function instead.' },
];

// Text rules (rounds 9-16): run on string/comment-stripped lines in both
// the pattern scan and the AST scan tail, so both paths agree.
const JS_TEXT_RULES = [
  { rule: 'throw-non-error', severity: 'medium', re: /\bthrow\s+['\"`]/, message: 'Throwing a string/non-Error loses the stack trace; throw new Error(...).' },
  { rule: 'parseint-no-radix', severity: 'low', re: /\bparseInt\s*\([^,)]*\)/, message: 'parseInt without radix guesses the base from the string; pass 10 explicitly.' },
  { rule: 'sync-io', severity: 'medium', re: /\b(?:readFileSync|writeFileSync|execSync)\s*\(/, message: 'Synchronous I/O blocks the event loop for every request; use the async API outside startup code.' },
  { rule: 'fetch-no-ok-check', severity: 'high', re: /\bfetch\s*\(/, message: 'fetch() result used without checking response.ok; HTTP 500 resolves as success.', wholeFileAbsent: /\.ok\b/ },
  { rule: 'exported-mutable-binding', severity: 'medium', re: /\bexport\s+let\s+/, message: 'Exported let binding is shared mutable module state; export a getter or a const object with controlled mutation.' },
  { rule: 'postmessage-no-origin', severity: 'high', re: /addEventListener\(\s*['\"`]{2}\s*,/, message: 'postMessage listener without an event.origin check accepts messages from any site.', wholeFileAbsent: /\.origin\b/ },
  { rule: 'await-in-loop', severity: 'medium', re: /for\s*\([^)]*\)\s*\{[^}]*\bawait\b/, message: 'await inside a loop serialises independent work; batch with Promise.all(map(...)) when order does not matter.' },
  { rule: 'process-exit', severity: 'medium', re: /\bprocess\.exit\s*\(/, message: 'process.exit() in library/request code kills in-flight work and skips cleanup; throw and let the entrypoint decide.' },
];

function stripStringsAndComments(line) {
  return line
    .replace(/\/\/.*$/, '')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

export function scanJavaScriptSource(source, file = '<inline>') {
  const text = String(source ?? '');
  const lines = text.split(/\r?\n/);
  const findings = [];
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const code = stripStringsAndComments(raw);
    for (const { rule, severity, re, message } of PATTERN_RULES) {
      if (re.test(code)) findings.push({ file, line: lineNo, rule, severity, message });
    }
    for (const { rule, severity, re, message, wholeFileAbsent } of JS_TEXT_RULES) {
      if (wholeFileAbsent && wholeFileAbsent.test(text)) continue;
      if (re.test(code)) findings.push({ file, line: lineNo, rule, severity, message });
    }
    const todo = raw.match(/(?:\/\/|#|\/\*|^\s*\*)\s*(TODO|FIXME|XXX|HACK)\b[:\s]?(.*)/);
    if (todo) findings.push({ file, line: lineNo, rule: todo[1].toLowerCase(), severity: todo[1] === 'FIXME' ? 'medium' : 'low', message: `${todo[1]}${todo[2] ? `: ${todo[2].trim().slice(0, 120)}` : ''}` });
  });
  // Unhandled-promise-ish: .then( present, no .catch(/.finally( in the file,
  // and the chain is not awaited/returned on that line.
  const hasCatch = /\.catch\s*\(/.test(text) || /\.finally\s*\(/.test(text);
  if (!hasCatch) {
    lines.forEach((raw, i) => {
      const code = stripStringsAndComments(raw);
      if (/\.then\s*\(/.test(code) && !/\b(await|return)\b/.test(code)) {
        findings.push({ file, line: i + 1, rule: 'unhandled-promise-ish', severity: 'medium', message: '.then() chain with no .catch()/.finally() in this file and not awaited/returned — rejections may be unhandled (heuristic).' });
      }
    });
  }
  if (/\bsetInterval\s*\(/.test(text) && !/\bclearInterval\s*\(/.test(text)) {
    const i = lines.findIndex((l) => /\bsetInterval\s*\(/.test(stripStringsAndComments(l)));
    findings.push({ file, line: i + 1, rule: 'interval-without-clear', severity: 'medium', message: 'setInterval with no clearInterval anywhere in the file leaks a timer and keeps the process alive.' });
  }
  // Floating promise (round 8): a bare statement call to a function declared
  // async in this file (or fetch) — no await/return/void/.catch — so a
  // rejection is unhandled and completion is invisible to the caller.
  const asyncFns = new Set([...text.matchAll(/\basync\s+function\s+(\w+)/g)].map((m) => m[1]));
  asyncFns.add('fetch');
  lines.forEach((raw, i) => {
    const code = stripStringsAndComments(raw).trim();
    const m = code.match(/^(\w+)\s*\(/);
    if (m && asyncFns.has(m[1]) && !/\.catch\s*\(|\.then\s*\(/.test(code)) {
      findings.push({ file, line: i + 1, rule: 'floating-promise', severity: 'high', message: `${m[1]}() returns a promise that is neither awaited, returned, voided nor .catch()-handled; rejections are unhandled.` });
    }
    if (/\bJSON\.parse\s*\(/.test(code) && !/\btry\s*\{/.test(text)) {
      findings.push({ file, line: i + 1, rule: 'unguarded-json-parse', severity: 'medium', message: 'JSON.parse() with no try/catch in this file throws on malformed input; guard external input.' });
    }
  });
  findings.sort((a, b) => a.line - b.line);
  return findings;
}


// ---------------------------------------------------------------------------
// Real AST analysis via the TypeScript compiler parser. TypeScript 7 is a
// native compiler with no JS API, so the parser comes from the official
// @typescript/typescript6 compatibility package when `typescript` itself
// exposes no createSourceFile. Regexes cannot tell `eval(` in a string
// or comment from a real call, cannot see that `obj.eval()` is not the global
// eval, and cannot judge a .then() chain's actual shape. The AST can.
// If typescript is not installed (standalone agent use), we fall back to the
// pattern scan and say so via `ast: false` — never claim AST we did not run.
// ---------------------------------------------------------------------------
let tsModule = null;
let tsLoadTried = false;
async function loadTypeScript() {
  if (!tsLoadTried) {
    tsLoadTried = true;
    try {
      const ts = (await import('typescript')).default;
      tsModule = typeof ts?.createSourceFile === 'function'
        ? ts
        : (await import('@typescript/typescript6')).default;
      if (typeof tsModule?.createSourceFile !== 'function') tsModule = null;
    } catch { tsModule = null; }
  }
  return tsModule;
}

const AST_MESSAGES = {
  eval: 'eval() executes arbitrary strings; replace with a parser or explicit dispatch.',
  'new-function': 'new Function() is eval in disguise; avoid generating code from strings.',
  'var-declaration': 'var is function-scoped and hoisted; prefer const/let.',
  'console-log': 'console.log left in source; use a logger or remove before shipping.',
  'empty-catch': 'Empty catch block silently swallows the exception; handle or log it.',
  'loose-equality': 'Loose == / != coerces types unpredictably; use === / !==.',
  'unhandled-promise-ish': '.then() chain with no .catch()/.finally() on the chain and not awaited/returned — rejections may be unhandled.',
  'async-foreach': 'forEach(async ...) does not await callbacks; rejections are unhandled — use for...of or Promise.all(map(...)).',
  'interval-without-clear': 'setInterval with no clearInterval anywhere in the file leaks a timer and keeps the process alive.',
  'async-promise-executor': 'async Promise executor: a throw inside becomes an unhandled rejection and resolve/reject are lost; use an async function instead.',
  'floating-promise': 'Promise neither awaited, returned, voided nor .catch()-handled; rejections are unhandled.',
  'unguarded-json-parse': 'JSON.parse() outside try/catch throws on malformed input; guard external input.',
};

export async function scanJavaScriptAst(source, file = '<inline>') {
  const ts = await loadTypeScript();
  if (!ts) return null;
  const text = String(source ?? '');
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX
    : /\.ts$/.test(file) ? ts.ScriptKind.TS
    : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const findings = [];
  const add = (node, rule, severity) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    findings.push({ file, line: line + 1, rule, severity, message: AST_MESSAGES[rule], via: 'ast' });
  };
  // A .then() is handled if anywhere up its call chain there is .catch/.finally,
  // or the chain expression is awaited/returned/assigned. We check ancestors
  // via a parent map built during the walk.
  const parents = new Map();
  const asyncFns = new Set(['fetch']);
  const collectAsync = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name
      && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) asyncFns.add(node.name.text);
    ts.forEachChild(node, collectAsync);
  };
  collectAsync(sf);
  const visit = (node, parent) => {
    if (parent) parents.set(node, parent);
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && expr.text === 'eval') add(node, 'eval', 'high');
      if (ts.isIdentifier(expr) && asyncFns.has(expr.text)
        && parent && ts.isExpressionStatement(parent)) add(node, 'floating-promise', 'high');
      if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)
        && expr.expression.text === 'JSON' && expr.name.text === 'parse') {
        let cur = parent; let guarded = false;
        while (cur) { if (ts.isTryStatement(cur)) { guarded = true; break; } cur = parents.get(cur); }
        if (!guarded) add(node, 'unguarded-json-parse', 'medium');
      }
      if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)
        && expr.expression.text === 'console' && ['log', 'debug'].includes(expr.name.text)) {
        add(node, 'console-log', 'low');
      }
      if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'forEach'
        && node.arguments?.length && (ts.isArrowFunction(node.arguments[0]) || ts.isFunctionExpression(node.arguments[0]))
        && node.arguments[0].modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) add(node, 'async-foreach', 'high');
      if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'then') {
        // Walk up the chain: .then().catch() etc.
        let cur = node; let handled = false;
        for (;;) {
          const p = parents.get(cur);
          if (!p) break;
          if (ts.isPropertyAccessExpression(p) && ['catch', 'finally'].includes(p.name.text)
            && ts.isCallExpression(parents.get(p))) { handled = true; break; }
          if (ts.isAwaitExpression(p) || ts.isReturnStatement(p)
            || ts.isVariableDeclaration(p) || ts.isBinaryExpression(p)
            || ts.isArrowFunction(p) || ts.isPropertyAssignment(p)) { handled = true; break; }
          if (ts.isCallExpression(p) || ts.isPropertyAccessExpression(p)) { cur = p; continue; }
          break;
        }
        // Only report the outermost .then in a chain once.
        const parent = parents.get(node);
        const isInnerThen = parent && ts.isPropertyAccessExpression(parent)
          && parent.name.text === 'then';
        if (!handled && !isInnerThen) add(node, 'unhandled-promise-ish', 'medium');
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'Function') add(node, 'new-function', 'high');
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'Promise' && node.arguments?.length
      && (ts.isArrowFunction(node.arguments[0]) || ts.isFunctionExpression(node.arguments[0]))
      && node.arguments[0].modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
      add(node, 'async-promise-executor', 'high');
    }
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) === 0
      && !(node.flags & ts.NodeFlags.Const)) add(node, 'var-declaration', 'low');
    if (ts.isCatchClause(node) && node.block.statements.length === 0) add(node, 'empty-catch', 'high');
    if (ts.isBinaryExpression(node)
      && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)) {
      add(node, 'loose-equality', 'medium');
    }
    ts.forEachChild(node, (child) => visit(child, node));
  };
  visit(sf, null);
  if (/\bsetInterval\s*\(/.test(text) && !/\bclearInterval\s*\(/.test(text)) {
    const i = text.split(/\r?\n/).findIndex((l) => /\bsetInterval\s*\(/.test(l));
    findings.push({ file, line: i + 1, rule: 'interval-without-clear', severity: 'medium', message: AST_MESSAGES['interval-without-clear'], via: 'ast' });
  }
  text.split(/\r?\n/).forEach((raw, i) => {
    const code = stripStringsAndComments(raw);
    for (const { rule, severity, re, message, wholeFileAbsent } of JS_TEXT_RULES) {
      if (wholeFileAbsent && wholeFileAbsent.test(text)) continue;
      if (re.test(code)) findings.push({ file, line: i + 1, rule, severity, message, via: 'text-rule' });
    }
  });
  // TODO/FIXME live in comments, which the AST drops: keep the raw-line scan
  // for those only, clearly the one non-AST rule.
  text.split(/\r?\n/).forEach((raw, i) => {
    const todo = raw.match(/(?:\/\/|#|\/\*|^\s*\*)\s*(TODO|FIXME|XXX|HACK)\b[:\s]?(.*)/);
    if (todo) findings.push({
      file, line: i + 1, rule: todo[1].toLowerCase(),
      severity: todo[1] === 'FIXME' ? 'medium' : 'low',
      message: `${todo[1]}${todo[2] ? `: ${todo[2].trim().slice(0, 120)}` : ''}`, via: 'comment-scan',
    });
  });
  findings.sort((a, b) => a.line - b.line);
  const parseErrors = (sf.parseDiagnostics || []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
  return { findings, parseErrors };
}

// Syntax check in-process via the TypeScript parser when available:
// spawning `node --check` per file made this agent's test the heaviest of
// the 25 (six child processes + the compiler load), and on throttled free
// hosting it blew the verify timeout while passing locally. The parser's
// own diagnostics are the same evidence without the process churn. Only
// when typescript is absent do we fall back to a spawned `node --check`.
async function syntaxCheck(content, file) {
  const ts = await loadTypeScript();
  if (ts) {
    const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX
      : /\.ts$/.test(file) ? ts.ScriptKind.TS
      : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
    const diags = sf.parseDiagnostics || [];
    if (!diags.length) return { syntaxOk: true, syntaxError: null };
    const detail = diags.slice(0, 3)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '))
      .join(' ');
    return { syntaxOk: false, syntaxError: detail };
  }
  const ext = ['.mjs', '.cjs', '.js'].includes(path.extname(file)) ? path.extname(file) : '.mjs';
  const tmp = path.join(os.tmpdir(), `vynth-js-scan-${process.pid}-${Math.random().toString(36).slice(2)}${ext}`);
  fs.writeFileSync(tmp, content);
  try {
    await execFileAsync(process.execPath, ['--check', tmp], { timeout: 10000 });
    return { syntaxOk: true, syntaxError: null };
  } catch (err) {
    const detail = String(err.stderr || err.message || 'syntax check failed').split('\n').filter(Boolean).slice(0, 3).join(' ');
    return { syntaxOk: false, syntaxError: detail };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Accepts file paths and/or { path|file, content|source } entries, so callers
// can scan a working tree or in-memory sources with the same code path.
export async function scanJavaScriptFiles(files = []) {
  const results = [];
  for (const entry of files) {
    const isPath = typeof entry === 'string';
    const file = isPath ? entry : entry.path || entry.file || '<inline>';
    let content = isPath ? null : entry.content ?? entry.source ?? null;
    if (isPath || content === null) {
      if (!fs.existsSync(file)) {
        results.push({ file, syntaxOk: false, syntaxError: 'file not found', findings: [] });
        continue;
      }
      content = fs.readFileSync(file, 'utf8');
    }
    const syntax = await syntaxCheck(content, file);
    const astResult = syntax.syntaxOk ? await scanJavaScriptAst(content, file) : null;
    results.push({
      file, ...syntax,
      ast: Boolean(astResult),
      findings: astResult ? astResult.findings : scanJavaScriptSource(content, file),
    });
  }
  const byRule = {};
  let findingCount = 0;
  for (const r of results) for (const f of r.findings) { byRule[f.rule] = (byRule[f.rule] || 0) + 1; findingCount += 1; }
  return {
    filesScanned: results.length,
    syntaxFailures: results.filter((r) => !r.syntaxOk).map((r) => r.file),
    findingCount,
    byRule,
    results,
  };
}

export function validateNodePackageJson(pkg = {}) {
  const warnings = [];
  const details = { scripts: Object.keys(pkg.scripts || {}), engines: pkg.engines || null };
  if (!pkg.name) warnings.push('Package should declare a "name".');
  if (!pkg.version || !/^\d+\.\d+\.\d+/.test(String(pkg.version))) warnings.push('Package should declare a semver "version" (x.y.z).');
  if (pkg.type !== 'module') warnings.push('Prefer "type": "module" for Node 24 ESM.');
  if (!pkg.scripts || !pkg.scripts.test) warnings.push('Package should declare a "test" script.');
  if (!pkg.engines || !pkg.engines.node) {
    warnings.push('Package should declare "engines": { "node": "..." } so the supported Node range is explicit.');
  } else if (!/(\d+|>=|<=|\^|~|\|\||\*|x)/.test(String(pkg.engines.node))) {
    warnings.push(`engines.node "${pkg.engines.node}" does not look like a version range.`);
  }
  for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
    if (/\brm\s+-rf\s+(\/|~|\.)(\s|$)/.test(String(cmd))) warnings.push(`Script "${name}" contains a destructive rm -rf; scope it to a build directory.`);
    if (/\b(curl|wget)\b[^|]*\|\s*(sh|bash)\b/.test(String(cmd))) warnings.push(`Script "${name}" pipes a download into a shell; pin and verify instead.`);
  }
  details.dependencyCount = Object.keys(pkg.dependencies || {}).length;
  details.devDependencyCount = Object.keys(pkg.devDependencies || {}).length;
  return { ok: warnings.length === 0, warnings, details };
}

export async function runAgent(input = {}) {
  const files = input.files || input.sources;
  if (Array.isArray(files) && files.length) {
    const scan = await scanJavaScriptFiles(files);
    const result = { status: scan.syntaxFailures.length ? 'failed' : 'completed', scan };
    if (input.fix) {
      const entries = [];
      for (const r of scan.results) {
        if (!r.findings.length) continue;
        const content = typeof r.file === 'string' && fs.existsSync(r.file) ? fs.readFileSync(r.file, 'utf8') : null;
        if (content === null) continue;
        const fix = autofixJavaScript(content);
        const rescan = await scanJavaScriptFiles([{ path: r.file, content: fix.fixedSource }]);
        entries.push({ file: r.file, fix, verification: verifyFix(r.findings, rescan.results[0].findings, fix.applied, rescan.results[0].syntaxOk) });
      }
      result.fix = aggregateFixes(entries);
    }
    return result;
  }
  if (input.file && fs.existsSync(input.file)) {
    const scan = await scanJavaScriptFiles([input.file]);
    const [only] = scan.results;
    // Preserve the original single-file shape; findings are additive.
    return { status: only.syntaxOk ? 'completed' : 'failed', file: input.file, syntaxOk: only.syntaxOk, syntaxError: only.syntaxError, findings: only.findings };
  }
  if (typeof input.source === 'string') {
    const scan = await scanJavaScriptFiles([{ path: input.filename || 'inline.mjs', content: input.source }]);
    const result = { status: scan.syntaxFailures.length ? 'failed' : 'completed', scan };
    if (input.fix) {
      const fix = autofixJavaScript(input.source);
      const rescan = await scanJavaScriptFiles([{ path: input.filename || 'inline.mjs', content: fix.fixedSource }]);
      result.fix = { ...fix, verification: verifyFix(
        scan.results[0].findings, rescan.results[0].findings, fix.applied, rescan.results[0].syntaxOk) };
    }
    return result;
  }
  return { status: 'completed', packageAudit: validateNodePackageJson(input.pkg || {}) };
}
