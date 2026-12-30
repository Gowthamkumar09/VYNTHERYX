import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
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
  { rule: 'console-log', severity: 'low', re: /\bconsole\.(log|debug)\s*\(/, message: 'console.log left in source; use a logger or remove before shipping.' },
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
  findings.sort((a, b) => a.line - b.line);
  return findings;
}

async function syntaxCheck(filePath) {
  try {
    await execFileAsync(process.execPath, ['--check', filePath], { timeout: 10000 });
    return { syntaxOk: true, syntaxError: null };
  } catch (err) {
    const detail = String(err.stderr || err.message || 'syntax check failed').split('\n').filter(Boolean).slice(0, 3).join(' ');
    return { syntaxOk: false, syntaxError: detail };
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
    let syntax;
    if (isPath || content === null) {
      if (!fs.existsSync(file)) {
        results.push({ file, syntaxOk: false, syntaxError: 'file not found', findings: [] });
        continue;
      }
      content = fs.readFileSync(file, 'utf8');
      syntax = await syntaxCheck(file);
    } else {
      const ext = ['.mjs', '.cjs', '.js'].includes(path.extname(file)) ? path.extname(file) : '.mjs';
      const tmp = path.join(os.tmpdir(), `vynth-js-scan-${process.pid}-${results.length}${ext}`);
      fs.writeFileSync(tmp, content);
      try {
        syntax = await syntaxCheck(tmp);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    results.push({ file, ...syntax, findings: scanJavaScriptSource(content, file) });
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
    return { status: scan.syntaxFailures.length ? 'failed' : 'completed', scan };
  }
  if (input.file && fs.existsSync(input.file)) {
    const scan = await scanJavaScriptFiles([input.file]);
    const [only] = scan.results;
    // Preserve the original single-file shape; findings are additive.
    return { status: only.syntaxOk ? 'completed' : 'failed', file: input.file, syntaxOk: only.syntaxOk, syntaxError: only.syntaxError, findings: only.findings };
  }
  if (typeof input.source === 'string') {
    const scan = await scanJavaScriptFiles([{ path: input.filename || 'inline.mjs', content: input.source }]);
    return { status: scan.syntaxFailures.length ? 'failed' : 'completed', scan };
  }
  return { status: 'completed', packageAudit: validateNodePackageJson(input.pkg || {}) };
}
