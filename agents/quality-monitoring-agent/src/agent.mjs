import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixQualityFiles } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// This agent owns code-quality trend metrics (test ratio, TODO/FIXME density,
// large files, duplicate lines). Secret scanning belongs to the security
// agent; scanTextForSecrets is kept only as a compatibility export and is no
// longer what runAgent does over a directory.

const SECRET_RULES = [
  { name: 'google-api-key', re: /AIza[0-9A-Za-z\-_]{30,}/ },
  { name: 'github-pat', re: /(ghp_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export function scanTextForSecrets(text) {
  const matches = [];
  for (const r of SECRET_RULES) if (r.re.test(text)) matches.push(r.name);
  return matches;
}

const TEST_FILE_RE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(py|go)$|(^|\/)test_[^/]+\.py$/;
const SOURCE_RE = /\.(m?js|cjs|ts|tsx|jsx|py|go|rs|java|c|cpp|h)$/;
const round = (n, places = 3) => Math.round(n * 10 ** places) / 10 ** places;

// files: [{ path, content }]. Pure and deterministic so trend snapshots can be
// stored by callers and diffed later; nothing is sampled or invented.
export function analyzeQuality(files = [], options = {}) {
  const largeFileLines = Number(options.largeFileLines) > 0 ? Number(options.largeFileLines) : 500;
  let totalLines = 0;
  let todoCount = 0;
  let fixmeCount = 0;
  const testFiles = [];
  const sourceFiles = [];
  const largeFiles = [];
  const lineOccurrences = new Map(); // normalised line -> { count, files:Set }

  for (const { path: filePath, content } of files) {
    const rel = String(filePath).replace(/\\/g, '/');
    const lines = String(content ?? '').split(/\r?\n/);
    totalLines += lines.length;
    if (TEST_FILE_RE.test(rel)) testFiles.push(rel);
    else if (SOURCE_RE.test(rel)) sourceFiles.push(rel);
    if (lines.length > largeFileLines) largeFiles.push({ file: rel, lines: lines.length });
    for (const line of lines) {
      if (/(?:\/\/|#|\/\*|^\s*\*|<!--)\s*TODO\b/.test(line)) todoCount += 1;
      if (/(?:\/\/|#|\/\*|^\s*\*|<!--)\s*FIXME\b/.test(line)) fixmeCount += 1;
      // Duplicate-line-ish: identical non-trivial lines (imports, braces and
      // short lines excluded) appearing more than once across the set.
      const norm = line.trim().replace(/\s+/g, ' ');
      if (norm.length < 24 || /^(import|from|export|require|[{}()[\];,]+$)/.test(norm)) continue;
      const entry = lineOccurrences.get(norm) || { count: 0, files: new Set() };
      entry.count += 1;
      entry.files.add(rel);
      lineOccurrences.set(norm, entry);
    }
  }

  const duplicates = [...lineOccurrences.entries()]
    .filter(([, e]) => e.count > 1)
    .map(([line, e]) => ({ line: line.slice(0, 120), occurrences: e.count, files: [...e.files].sort() }))
    .sort((a, b) => b.occurrences - a.occurrences);
  const duplicateLineCount = duplicates.reduce((sum, d) => sum + (d.occurrences - 1), 0);
  const denominator = sourceFiles.length + testFiles.length;

  const metrics = {
    filesAnalyzed: files.length,
    sourceFiles: sourceFiles.length,
    testFiles: testFiles.length,
    // Share of code files that are tests, and tests per source file.
    testFileRatio: denominator ? round(testFiles.length / denominator) : null,
    testToSourceRatio: sourceFiles.length ? round(testFiles.length / sourceFiles.length) : null,
    totalLines,
    todoCount,
    fixmeCount,
    todoDensityPer1000Lines: totalLines ? round(((todoCount + fixmeCount) / totalLines) * 1000, 2) : null,
    largeFileThresholdLines: largeFileLines,
    largeFileCount: largeFiles.length,
    largeFiles: largeFiles.sort((a, b) => b.lines - a.lines),
    duplicateLineCount,
    duplicateLineRatio: totalLines ? round(duplicateLineCount / totalLines) : null,
    topDuplicates: duplicates.slice(0, 10),
  };

  const findings = [];
  if (denominator && metrics.testFileRatio === 0) findings.push('No test files found among the analyzed code files.');
  else if (denominator && metrics.testFileRatio < 0.15) findings.push(`Test file ratio is ${metrics.testFileRatio} (< 0.15); coverage of new code is likely thin.`);
  if (metrics.todoDensityPer1000Lines !== null && metrics.todoDensityPer1000Lines > 10) findings.push(`TODO/FIXME density is ${metrics.todoDensityPer1000Lines} per 1000 lines (> 10).`);
  if (largeFiles.length) findings.push(`${largeFiles.length} file(s) exceed ${largeFileLines} lines; largest: ${metrics.largeFiles[0].file} (${metrics.largeFiles[0].lines} lines).`);
  if (metrics.duplicateLineRatio !== null && metrics.duplicateLineRatio > 0.05) findings.push(`Duplicate-line ratio is ${metrics.duplicateLineRatio} (> 0.05); extract shared helpers instead of copying lines.`);

  return { metrics, findings };
}

// Trend = current metrics minus a caller-supplied previous snapshot (the
// metrics object from an earlier analyzeQuality/runAgent call). Without a
// previous snapshot, trend is null — a baseline is never fabricated.
export function qualityTrend(current, previous) {
  if (!current || !previous) return null;
  const keys = ['testFileRatio', 'todoDensityPer1000Lines', 'largeFileCount', 'duplicateLineRatio', 'totalLines', 'testFiles', 'sourceFiles'];
  const deltas = {};
  for (const key of keys) {
    deltas[key] = typeof current[key] === 'number' && typeof previous[key] === 'number'
      ? round(current[key] - previous[key])
      : null;
  }
  const direction = (delta, lowerIsBetter) => (delta === null || delta === 0 ? 'flat' : (delta < 0) === lowerIsBetter ? 'improving' : 'worsening');
  return {
    deltas,
    directions: {
      testFileRatio: direction(deltas.testFileRatio, false),
      todoDensityPer1000Lines: direction(deltas.todoDensityPer1000Lines, true),
      largeFileCount: direction(deltas.largeFileCount, true),
      duplicateLineRatio: direction(deltas.duplicateLineRatio, true),
    },
  };
}

export async function runAgent(input = {}) {
  if (input.text) {
    // Compatibility path only; directory scans below report quality, not secrets.
    const leaks = scanTextForSecrets(input.text);
    return { status: leaks.length === 0 ? 'completed' : 'failed', leaks };
  }
  let files;
  if (Array.isArray(input.files)) {
    files = input.files.map((f) => (typeof f === 'string'
      ? { path: f, content: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '' }
      : { path: f.path || f.file || '<inline>', content: f.content ?? f.source ?? '' }));
  } else {
    const targetDir = path.resolve(input.targetDir || process.cwd());
    files = walkSourceFiles(targetDir, /\.(m?js|cjs|ts|tsx|jsx|py|go|rs|java|c|cpp|h|json|md|ya?ml)$/)
      .map((full) => ({ path: path.relative(targetDir, full), content: fs.readFileSync(full, 'utf8') }));
  }
  const { metrics, findings } = analyzeQuality(files, input);
  const result = {
    status: 'completed',
    quality: metrics,
    findings,
    trend: qualityTrend(metrics, input.previous || input.previousMetrics || null),
  };
  if (input.fix) {
    const fix = autofixQualityFiles(files);
    const reanalysis = analyzeQuality(fix.fixedFiles, input);
    result.fix = {
      ...fix,
      // Whitespace/newline fixes are verified by re-analysis not worsening
      // quality metrics (TODO/duplicate findings are refused, not hidden).
      verification: {
        verified: fix.applied.length > 0
          && reanalysis.metrics.todoCount === metrics.todoCount
          && reanalysis.metrics.duplicateLineCount <= metrics.duplicateLineCount,
        todoCountBefore: metrics.todoCount,
        todoCountAfter: reanalysis.metrics.todoCount,
      },
    };
  }
  return result;
}
