#!/usr/bin/env node
/**
 * Coverage measurement for every surface (#114): API, agents, web.
 *
 * Each suite runs under Node's built-in coverage with the lcov
 * reporter; lcov records are merged per file (max hits per
 * line/branch/function), so the 26 agent suites combine into one
 * honest agents figure instead of an average of percentages.
 *
 * Output (coverage/ is gitignored):
 *   coverage/coverage-summary.json  all surfaces + overall + gates
 *   coverage/<surface>.json         per-surface detail
 *   coverage/<surface>.lcov         merged lcov for the surface
 *
 * Report-only by default. Turn any metric into a gate via env, e.g.
 *   COVERAGE_MIN_API_LINES=70 COVERAGE_MIN_AGENTS_LINES=80 \
 *   COVERAGE_MIN_WEB_LINES=0 COVERAGE_MIN_OVERALL_BRANCHES=60 \
 *     npm run coverage
 * COVERAGE_MIN_LINES is the legacy name and still gates API lines.
 * Select a subset with --surface=api,agents or COVERAGE_SURFACES=web.
 * COVERAGE_OUTPUT_DIR overrides the output directory.
 *
 * Honest limits:
 * - Percentages are over files Node actually instrumented (loaded by
 *   a test). Source files no test loads are listed as
 *   uninstrumentedFiles; they are NOT silently counted as covered,
 *   but their executable-line denominator is unknown, so they cannot
 *   be folded into the percentage either.
 * - Web tests are source-level assertions: they execute no web
 *   source, so web measures 0% with 0 instrumented files. Node's
 *   vacuous "all files 100%" for an empty instrumented set is
 *   discarded, never reported. Overall therefore merges API+agents
 *   only; gate web separately once component/browser tests exist.
 * - API coverage is of the tsx-transpiled sources Node loads.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SURFACES = ['api', 'agents', 'web'];
const METRICS = ['lines', 'branches', 'functions'];

// ── lcov parsing / merging ──────────────────────────────────────────────────

/**
 * Parse lcov text into Map<repoRelativeFile, {lines, branches, functions}>
 * where each inner map is key -> max hit count. SF paths are resolved
 * against the suite cwd, then made repo-relative.
 */
export function parseLcov(text, cwd, repoRoot = root) {
  const files = new Map();
  let current = null;
  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('SF:')) {
      const abs = path.resolve(cwd, line.slice(3));
      const rel = path.relative(repoRoot, abs).split(path.sep).join('/');
      current = files.get(rel) ?? { lines: new Map(), branches: new Map(), functions: new Map() };
      files.set(rel, current);
    } else if (!current) {
      continue;
    } else if (line.startsWith('DA:')) {
      const [lineNo, hits] = line.slice(3).split(',');
      const key = Number(lineNo);
      current.lines.set(key, Math.max(current.lines.get(key) ?? 0, Number(hits) || 0));
    } else if (line.startsWith('BRDA:')) {
      const [lineNo, block, branch, hits] = line.slice(5).split(',');
      const key = `${lineNo},${block},${branch}`;
      const n = hits === '-' ? 0 : Number(hits) || 0;
      current.branches.set(key, Math.max(current.branches.get(key) ?? 0, n));
    } else if (line.startsWith('FNDA:')) {
      const comma = line.indexOf(',', 5);
      const hits = Number(line.slice(5, comma)) || 0;
      const name = line.slice(comma + 1);
      current.functions.set(name, Math.max(current.functions.get(name) ?? 0, hits));
    } else if (line === 'end_of_record') {
      current = null;
    }
  }
  return files;
}

/** Merge several parseLcov maps (max hits win, per file/metric/key). */
export function mergeCoverage(maps) {
  const merged = new Map();
  for (const map of maps) {
    for (const [file, rec] of map) {
      const target = merged.get(file) ?? { lines: new Map(), branches: new Map(), functions: new Map() };
      for (const metric of METRICS) {
        for (const [key, hits] of rec[metric]) {
          target[metric].set(key, Math.max(target[metric].get(key) ?? 0, hits));
        }
      }
      merged.set(file, target);
    }
  }
  return merged;
}

const pct = (covered, total) =>
  total === 0 ? 0 : Number(((covered / total) * 100).toFixed(2));

/** Counts + percentages over the instrumented files in a merged map. */
export function summarizeCoverage(merged) {
  const totals = {
    lines: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
  };
  for (const rec of merged.values()) {
    for (const metric of METRICS) {
      totals[metric].total += rec[metric].size;
      for (const hits of rec[metric].values()) {
        if (hits > 0) totals[metric].covered += 1;
      }
    }
  }
  return {
    linePercent: pct(totals.lines.covered, totals.lines.total),
    branchPercent: pct(totals.branches.covered, totals.branches.total),
    functionPercent: pct(totals.functions.covered, totals.functions.total),
    coveredLines: totals.lines.covered,
    totalLines: totals.lines.total,
    coveredBranches: totals.branches.covered,
    totalBranches: totals.branches.total,
    coveredFunctions: totals.functions.covered,
    totalFunctions: totals.functions.total,
    instrumentedFiles: merged.size,
  };
}

/** Render a merged map back to lcov (for coverage/<surface>.lcov). */
export function toLcov(merged) {
  const out = [];
  for (const file of [...merged.keys()].sort()) {
    const rec = merged.get(file);
    out.push('TN:', `SF:${file}`);
    for (const [name, hits] of [...rec.functions.entries()].sort()) {
      out.push(`FNDA:${hits},${name}`);
    }
    out.push(`FNF:${rec.functions.size}`);
    out.push(`FNH:${[...rec.functions.values()].filter((h) => h > 0).length}`);
    for (const [key, hits] of [...rec.branches.entries()].sort()) {
      out.push(`BRDA:${key},${hits}`);
    }
    out.push(`BRF:${rec.branches.size}`);
    out.push(`BRH:${[...rec.branches.values()].filter((h) => h > 0).length}`);
    for (const [lineNo, hits] of [...rec.lines.entries()].sort((a, b) => a[0] - b[0])) {
      out.push(`DA:${lineNo},${hits}`);
    }
    out.push(`LF:${rec.lines.size}`);
    out.push(`LH:${[...rec.lines.values()].filter((h) => h > 0).length}`);
    out.push('end_of_record');
  }
  return `${out.join('\n')}\n`;
}

// ── thresholds / surface selection ──────────────────────────────────────────

/**
 * Env gates: COVERAGE_MIN_<API|AGENTS|WEB|OVERALL>_<LINES|BRANCHES|FUNCTIONS>.
 * Legacy COVERAGE_MIN_LINES gates API lines when the explicit name is unset.
 * Returns { api: {lines: n}, ... }; throws on a non-numeric/out-of-range value.
 */
export function parseThresholds(env = process.env) {
  const thresholds = {};
  const read = (name) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error(`${name} must be a number between 0 and 100, got "${raw}"`);
    }
    return value;
  };
  for (const surface of [...SURFACES, 'overall']) {
    for (const metric of METRICS) {
      const value = read(`COVERAGE_MIN_${surface.toUpperCase()}_${metric.toUpperCase()}`);
      if (value !== undefined) (thresholds[surface] ??= {})[metric] = value;
    }
  }
  const legacy = read('COVERAGE_MIN_LINES');
  if (legacy !== undefined && thresholds.api?.lines === undefined) {
    (thresholds.api ??= {}).lines = legacy;
  }
  return thresholds;
}

/** Compare measured surfaces against gates; returns failure strings. */
export function evaluateThresholds(measured, thresholds) {
  const failures = [];
  const field = { lines: 'linePercent', branches: 'branchPercent', functions: 'functionPercent' };
  for (const [surface, gates] of Object.entries(thresholds)) {
    const actual = measured[surface];
    if (!actual) {
      failures.push(`${surface}: gate set but surface was not measured`);
      continue;
    }
    for (const [metric, min] of Object.entries(gates)) {
      if (min > 0 && actual[field[metric]] < min) {
        failures.push(
          `${surface} ${metric} ${actual[field[metric]]}% < COVERAGE_MIN_${surface.toUpperCase()}_${metric.toUpperCase()}=${min}%`,
        );
      }
    }
  }
  return failures;
}

export function selectSurfaces(argv = [], env = process.env) {
  const arg = argv.find((a) => a.startsWith('--surface='));
  const raw = arg ? arg.slice('--surface='.length) : env.COVERAGE_SURFACES;
  if (!raw) return [...SURFACES];
  const selected = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = selected.filter((s) => !SURFACES.includes(s));
  if (unknown.length > 0 || selected.length === 0) {
    throw new Error(`unknown coverage surface(s): ${unknown.join(', ') || '(none)'}; expected ${SURFACES.join(', ')}`);
  }
  return SURFACES.filter((s) => selected.includes(s));
}

// ── surface definitions ─────────────────────────────────────────────────────

function walkFiles(dir, keep) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, keep));
    else if (keep(full)) out.push(full);
  }
  return out.sort();
}

const rel = (abs) => path.relative(root, abs).split(path.sep).join('/');

function registeredAgents() {
  const agentsDir = path.join(root, 'agents');
  return fs
    .readdirSync(agentsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .filter((name) => name === '_shared' || fs.existsSync(path.join(agentsDir, name, 'manifest.json')));
}

function surfaceRuns(surface, specDir) {
  if (surface === 'api') {
    return [{
      label: 'api',
      cwd: path.join(root, 'apps', 'api'),
      args: [
        '--import', 'tsx',
        '--experimental-test-coverage',
        '--test-coverage-include=src/**',
        '--test-reporter=lcov', '--test-reporter=spec',
        '--test-reporter-destination', 'stdout',
        '--test-reporter-destination', path.join(specDir, 'api.spec.txt'),
        '--test', 'test/**/*.test.ts',
      ],
    }];
  }
  if (surface === 'web') {
    const testFiles = walkFiles(path.join(root, 'apps', 'web', 'test'), (f) => f.endsWith('.test.mjs'))
      .map((f) => path.relative(path.join(root, 'apps', 'web'), f));
    return [{
      label: 'web',
      cwd: path.join(root, 'apps', 'web'),
      args: [
        '--experimental-test-coverage',
        '--test-coverage-include=src/**',
        '--test-reporter=lcov', '--test-reporter=spec',
        '--test-reporter-destination', 'stdout',
        '--test-reporter-destination', path.join(specDir, 'web.spec.txt'),
        '--test', ...testFiles,
      ],
    }];
  }
  // agents: one process per registered agent (+ _shared), cwd set to the
  // agent dir exactly like scripts/run-agent-tests.mjs, lcov merged after.
  return registeredAgents().flatMap((name) => {
    const dir = path.join(root, 'agents', name);
    const testFiles = fs.existsSync(path.join(dir, 'test'))
      ? fs.readdirSync(path.join(dir, 'test')).filter((f) => f.endsWith('.test.mjs')).sort()
      : [];
    if (testFiles.length === 0) return [];
    const includes = name === '_shared'
      ? ['--test-coverage-include=*.mjs', '--test-coverage-include=../registry.mjs']
      : [
          '--test-coverage-include=src/**',
          '--test-coverage-include=../_shared/*.mjs',
          '--test-coverage-include=../registry.mjs',
        ];
    return [{
      label: `agents/${name}`,
      cwd: dir,
      args: [
        '--experimental-test-coverage',
        ...includes,
        '--test-reporter=lcov', '--test-reporter=spec',
        '--test-reporter-destination', 'stdout',
        '--test-reporter-destination', path.join(specDir, `agents-${name}.spec.txt`),
        '--test', ...testFiles.map((f) => path.join('test', f)),
      ],
    }];
  });
}

function surfaceSourceFiles(surface) {
  if (surface === 'api') {
    return walkFiles(path.join(root, 'apps', 'api', 'src'), (f) => f.endsWith('.ts')).map(rel);
  }
  if (surface === 'web') {
    return walkFiles(
      path.join(root, 'apps', 'web', 'src'),
      (f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.endsWith('.d.ts'),
    ).map(rel);
  }
  const files = [
    ...walkFiles(path.join(root, 'agents', '_shared'), (f) => f.endsWith('.mjs') && !f.includes(`${path.sep}test${path.sep}`)),
    path.join(root, 'agents', 'registry.mjs'),
  ];
  for (const name of registeredAgents()) {
    if (name === '_shared') continue;
    files.push(...walkFiles(path.join(root, 'agents', name, 'src'), (f) => f.endsWith('.mjs')));
  }
  return files.map(rel).sort();
}

const SURFACE_SCOPE = {
  api: 'apps/api/src (API test suite, tsx-transpiled)',
  agents: 'agents/*/src + agents/_shared + agents/registry.mjs (25 registered agents + _shared suites, lcov-merged)',
  web: 'apps/web/src (web shell tests; source-level assertions execute no web source)',
};

// ── main ────────────────────────────────────────────────────────────────────

function runSurface(surface, outputDir) {
  const specDir = path.join(outputDir, '.spec');
  fs.mkdirSync(specDir, { recursive: true });
  const runs = surfaceRuns(surface, specDir);
  const maps = [];
  const suiteResults = [];
  let tests = 0;
  let passed = 0;
  let failed = 0;
  for (const run of runs) {
    const result = spawnSync(process.execPath, run.args, {
      cwd: run.cwd,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      // Strip test-runner context: when coverage itself is spawned from
      // a test, NODE_TEST_CONTEXT would make child suites misreport.
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        NODE_TEST_WORKER_ID: undefined,
        VYNTHERYX_COVERAGE_RUN: '1',
      },
    });
    maps.push(parseLcov(result.stdout ?? '', run.cwd));
    // The second --test-reporter-destination is the spec file path.
    const destIdx = run.args.map((a, i) => (a === '--test-reporter-destination' ? i : -1)).filter((i) => i >= 0);
    let spec = '';
    try {
      spec = fs.readFileSync(run.args[destIdx[1] + 1], 'utf8');
    } catch { /* spec file optional; exit status still gates */ }
    const count = (label) => Number(spec.match(new RegExp(`ℹ ${label} (\\d+)`))?.[1] ?? 0);
    tests += count('tests');
    passed += count('pass');
    failed += count('fail');
    suiteResults.push({ suite: run.label, status: result.status ?? 1 });
    if (result.status !== 0) {
      console.error(`coverage: suite ${run.label} failed (exit ${result.status})`);
      console.error(spec.slice(-4000));
      if (result.stderr) console.error(String(result.stderr).slice(-2000));
    }
  }
  const merged = mergeCoverage(maps);
  const summary = summarizeCoverage(merged);
  const sourceFiles = surfaceSourceFiles(surface);
  const uninstrumentedFiles = sourceFiles.filter((f) => !merged.has(f));
  const detail = {
    surface,
    scope: SURFACE_SCOPE[surface],
    ...summary,
    sourceFiles: sourceFiles.length,
    uninstrumentedFiles,
    suites: suiteResults.length,
    failedSuites: suiteResults.filter((s) => s.status !== 0).map((s) => s.suite),
    tests,
    passed,
    failed,
    note: surface === 'web' && summary.instrumentedFiles === 0
      ? 'No web source was executed by the web tests (source-level assertions only); 0% is the actual executed coverage, not a measurement error.'
      : 'Percentages cover instrumented (loaded) files only; uninstrumentedFiles were never loaded by a test.',
  };
  fs.writeFileSync(path.join(outputDir, `${surface}.json`), `${JSON.stringify(detail, null, 2)}\n`);
  fs.writeFileSync(path.join(outputDir, `${surface}.lcov`), toLcov(merged));
  return { detail, merged };
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let surfaces;
  let thresholds;
  try {
    surfaces = selectSurfaces(argv, env);
    thresholds = parseThresholds(env);
  } catch (err) {
    console.error(`coverage: ${err.message}`);
    return 2;
  }
  const outputDir = env.COVERAGE_OUTPUT_DIR
    ? path.resolve(env.COVERAGE_OUTPUT_DIR)
    : path.join(root, 'coverage');
  fs.mkdirSync(outputDir, { recursive: true });

  const measured = {};
  const mergedBySurface = {};
  for (const surface of surfaces) {
    const { detail, merged } = runSurface(surface, outputDir);
    measured[surface] = detail;
    mergedBySurface[surface] = merged;
    console.log(
      `coverage ${surface}: lines ${detail.linePercent}% branches ${detail.branchPercent}% ` +
      `functions ${detail.functionPercent}% (${detail.instrumentedFiles}/${detail.sourceFiles} files instrumented, ` +
      `${detail.passed}/${detail.tests} tests passed)`,
    );
  }
  // Overall merges instrumented API+agents records; web contributes no
  // instrumented denominator (see header) and is gated separately.
  const overallMerged = mergeCoverage(
    surfaces.filter((s) => s !== 'web').map((s) => mergedBySurface[s]),
  );
  measured.overall = {
    surface: 'overall',
    scope: 'API + agents instrumented files merged (web excluded: no executed source; gate web separately)',
    ...summarizeCoverage(overallMerged),
  };
  console.log(
    `coverage overall (api+agents): lines ${measured.overall.linePercent}% ` +
    `branches ${measured.overall.branchPercent}% functions ${measured.overall.functionPercent}%`,
  );

  const gateFailures = evaluateThresholds(measured, thresholds);
  const summary = {
    generatedAt: new Date().toISOString(),
    mode: Object.keys(thresholds).length === 0 ? 'report-only' : 'gated',
    thresholds,
    surfaces: measured,
    gateFailures,
    // Back-compat with the pre-surface summary shape (API figures).
    ...(measured.api
      ? {
          scope: measured.api.scope,
          linePercent: measured.api.linePercent,
          branchPercent: measured.api.branchPercent,
          functionPercent: measured.api.functionPercent,
        }
      : {}),
  };
  fs.writeFileSync(
    path.join(outputDir, 'coverage-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  console.log(`coverage summary: ${path.join(outputDir, 'coverage-summary.json')}`);

  const failedSuites = surfaces.flatMap((s) => measured[s].failedSuites);
  if (failedSuites.length > 0) {
    console.error(`coverage: test suite(s) failed: ${failedSuites.join(', ')}`);
    return 1;
  }
  if (gateFailures.length > 0) {
    for (const failure of gateFailures) console.error(`coverage gate: ${failure}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
