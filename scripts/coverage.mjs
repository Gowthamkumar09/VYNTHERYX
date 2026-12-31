#!/usr/bin/env node
/**
 * Coverage measurement (#114), CI-safe without a workflow edit:
 * runs the API test suite under Node's built-in coverage, parses the
 * summary, writes coverage/coverage-summary.json (gitignored) and
 * prints the totals. Report-only by default; set COVERAGE_MIN_LINES
 * (e.g. in CI) to turn it into a gate that exits 1 below threshold.
 * Honest limit: coverage is of the tsx-transpiled sources Node loads,
 * and agent/web suites are not included yet.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync(
  process.execPath,
  [
    '--import', 'tsx',
    '--experimental-test-coverage',
    '--test-coverage-include=src/**',
    '--test',
    'test/**/*.test.ts',
  ],
  // cwd must be apps/api, exactly like the workspace test script:
  // parts of the suite resolve repo paths relative to cwd.
  { cwd: path.join(root, 'apps', 'api'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
const out = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
if (result.status !== 0) {
  console.error(out.slice(-8000));
  console.error('coverage: test suite failed, coverage not reported');
  process.exit(result.status ?? 1);
}
// Node prints a table ending in: all files | <line%> | <branch%> | <func%>
const match = out.match(/all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/);
if (!match) {
  console.error(out.slice(-8000));
  console.error('coverage: could not parse Node coverage summary');
  process.exit(1);
}
const summary = {
  scope: 'apps/api/src (API test suite, tsx-transpiled)',
  linePercent: Number(match[1]),
  branchPercent: Number(match[2]),
  functionPercent: Number(match[3]),
  generatedAt: new Date().toISOString(),
};
fs.mkdirSync(path.join(root, 'coverage'), { recursive: true });
fs.writeFileSync(
  path.join(root, 'coverage', 'coverage-summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
);
console.log(JSON.stringify(summary, null, 2));
const min = Number(process.env.COVERAGE_MIN_LINES || 0);
if (min > 0 && summary.linePercent < min) {
  console.error(`coverage gate: line ${summary.linePercent}% < COVERAGE_MIN_LINES=${min}%`);
  process.exit(1);
}
