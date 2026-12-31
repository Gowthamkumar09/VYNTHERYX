import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const script = path.join(root, 'scripts', 'coverage.mjs');

// The coverage script is plain .mjs (no type declarations); import it
// dynamically for unit tests of its pure helpers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const coverage: any = await import(pathToFileURL(script).href);

describe('coverage script: lcov merge + thresholds', () => {
  it('merges lcov records across suites by max hits, not by averaging', () => {
    const a = coverage.parseLcov(
      ['SF:src/agent.mjs', 'FNDA:1,run', 'FNDA:0,dead', 'BRDA:1,0,0,1', 'BRDA:1,0,1,0',
       'DA:1,1', 'DA:2,0', 'DA:3,5', 'end_of_record'].join('\n'),
      path.join(root, 'agents', 'backend-agent'),
      root,
    );
    const b = coverage.parseLcov(
      ['SF:../backend-agent/src/agent.mjs', 'FNDA:0,run', 'FNDA:2,dead',
       'BRDA:1,0,0,0', 'BRDA:1,0,1,3', 'DA:1,0', 'DA:2,7', 'DA:3,0', 'end_of_record'].join('\n'),
      path.join(root, 'agents', '_shared'),
      root,
    );
    const merged = coverage.mergeCoverage([a, b]);
    assert.deepEqual([...merged.keys()], ['agents/backend-agent/src/agent.mjs']);
    const summary = coverage.summarizeCoverage(merged);
    assert.equal(summary.linePercent, 100);
    assert.equal(summary.branchPercent, 100);
    assert.equal(summary.functionPercent, 100);
    assert.equal(summary.instrumentedFiles, 1);
  });

  it('empty instrumented set measures 0%, never a vacuous 100%', () => {
    const summary = coverage.summarizeCoverage(new Map());
    assert.equal(summary.linePercent, 0);
    assert.equal(summary.instrumentedFiles, 0);
  });

  it('parses per-surface env gates and the legacy COVERAGE_MIN_LINES', () => {
    const thresholds = coverage.parseThresholds({
      COVERAGE_MIN_LINES: '55',
      COVERAGE_MIN_AGENTS_BRANCHES: '60',
      COVERAGE_MIN_WEB_LINES: '0',
      COVERAGE_MIN_OVERALL_FUNCTIONS: '70.5',
    });
    assert.deepEqual(thresholds, {
      api: { lines: 55 },
      agents: { branches: 60 },
      web: { lines: 0 },
      overall: { functions: 70.5 },
    });
    assert.throws(() => coverage.parseThresholds({ COVERAGE_MIN_API_LINES: '101' }), /between 0 and 100/);
    assert.throws(() => coverage.parseThresholds({ COVERAGE_MIN_API_LINES: 'high' }), /between 0 and 100/);
    assert.deepEqual(coverage.parseThresholds({}), {}, 'default is report-only');
  });

  it('evaluates gates against measured surfaces', () => {
    const measured = {
      api: { linePercent: 80, branchPercent: 70, functionPercent: 75 },
      web: { linePercent: 0, branchPercent: 0, functionPercent: 0 },
    };
    assert.deepEqual(coverage.evaluateThresholds(measured, { api: { lines: 80 } }), []);
    assert.match(
      coverage.evaluateThresholds(measured, { web: { lines: 1 } })[0],
      /web lines 0% < COVERAGE_MIN_WEB_LINES=1%/,
    );
    assert.match(
      coverage.evaluateThresholds(measured, { agents: { lines: 1 } })[0],
      /not measured/,
    );
  });

  it('selects surfaces from flag/env and rejects unknown names', () => {
    assert.deepEqual(coverage.selectSurfaces([], {}), ['api', 'agents', 'web']);
    assert.deepEqual(coverage.selectSurfaces(['--surface=web,api'], {}), ['api', 'web']);
    assert.deepEqual(coverage.selectSurfaces([], { COVERAGE_SURFACES: 'agents' }), ['agents']);
    assert.throws(() => coverage.selectSurfaces(['--surface=nope'], {}), /unknown coverage surface/);
  });
});

describe('coverage script: end-to-end (web surface)', () => {
  // Inside a coverage run this suite is itself being measured; spawning
  // a nested coverage run would distort timing, so only spawn standalone.
  const nested = process.env.VYNTHERYX_COVERAGE_RUN === '1';

  function runCoverage(env: Record<string, string>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-cov-'));
    const result = spawnSync(process.execPath, [script, '--surface=web'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, COVERAGE_OUTPUT_DIR: dir, ...env },
    });
    const summaryPath = path.join(dir, 'coverage-summary.json');
    const summary = fs.existsSync(summaryPath)
      ? JSON.parse(fs.readFileSync(summaryPath, 'utf8'))
      : null;
    return { dir, result, summary };
  }

  it('reports actual web coverage (0 executed) and writes per-surface JSON', { skip: nested }, () => {
    const { dir, result, summary } = runCoverage({});
    try {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(summary.mode, 'report-only');
      assert.equal(summary.surfaces.web.linePercent, 0);
      assert.equal(summary.surfaces.web.instrumentedFiles, 0);
      assert.ok(summary.surfaces.web.sourceFiles > 20);
      assert.equal(summary.surfaces.web.uninstrumentedFiles.length, summary.surfaces.web.sourceFiles);
      assert.ok(summary.surfaces.web.passed > 0);
      assert.ok(fs.existsSync(path.join(dir, 'web.json')));
      assert.ok(fs.existsSync(path.join(dir, 'web.lcov')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('env gate above the measured value exits 1; invalid gate exits 2', { skip: nested }, () => {
    const gated = runCoverage({ COVERAGE_MIN_WEB_LINES: '1' });
    try {
      assert.equal(gated.result.status, 1);
      assert.match(gated.result.stderr, /coverage gate: web lines 0%/);
      assert.equal(gated.summary.mode, 'gated');
    } finally {
      fs.rmSync(gated.dir, { recursive: true, force: true });
    }
    const invalid = runCoverage({ COVERAGE_MIN_WEB_LINES: 'banana' });
    try {
      assert.equal(invalid.result.status, 2);
      assert.match(invalid.result.stderr, /between 0 and 100/);
    } finally {
      fs.rmSync(invalid.dir, { recursive: true, force: true });
    }
  });
});
