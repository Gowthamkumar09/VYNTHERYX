#!/usr/bin/env node
/**
 * applications/* Python tests runner (roadmap #115), CI-safe without a
 * workflow edit: `npm run test:applications` locally, or one owner-pasted
 * CI step running the same command.
 *
 * Every generated application is stdlib-only (its requirements.txt says
 * so), so this needs no pip install and no network: it discovers
 * applications/<app>/tests/test_*.py and runs `python -m unittest`
 * per app with a scrubbed environment (no inherited secrets), a
 * per-app timeout, and bytecode writing disabled so the tree stays
 * clean. Exit 1 if any app fails, times out, or has no tests — a
 * silently skipped app must never read as green.
 *
 * Usage: node scripts/run-application-tests.mjs [--json] [--only <app>]
 * Python binary: $PYTHON, else python3, else python.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appsDir = path.join(root, 'applications');
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
const TIMEOUT_MS = Number(process.env.APPLICATION_TEST_TIMEOUT_MS || 60_000);

function pythonBinary() {
  const candidates = [process.env.PYTHON, 'python3', 'python'].filter(Boolean);
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return bin;
  }
  return null;
}

const python = pythonBinary();
if (!python) {
  console.error('run-application-tests: no python3/python on PATH (set $PYTHON)');
  process.exit(1);
}

const appNames = fs
  .readdirSync(appsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => !only || name === only)
  .sort();

if (appNames.length === 0) {
  console.error(`run-application-tests: no applications matched${only ? ` --only ${only}` : ''}`);
  process.exit(1);
}

// Scrubbed env: generated-app tests must not inherit operator secrets.
const childEnv = {
  PATH: process.env.PATH ?? '',
  HOME: process.env.HOME ?? '',
  LANG: process.env.LANG ?? 'C.UTF-8',
  PYTHONDONTWRITEBYTECODE: '1',
  PYTHONNOUSERSITE: '1',
};

const results = [];
for (const name of appNames) {
  const appDir = path.join(appsDir, name);
  const testsDir = path.join(appDir, 'tests');
  const testFiles = fs.existsSync(testsDir)
    ? fs.readdirSync(testsDir).filter((f) => /^test_.*\.py$/.test(f))
    : [];
  if (testFiles.length === 0) {
    results.push({ app: name, ok: false, tests: 0, error: 'no tests/test_*.py found' });
    continue;
  }
  const started = Date.now();
  const run = spawnSync(
    python,
    ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'],
    {
      cwd: appDir,
      env: childEnv,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  const out = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const ranMatch = out.match(/Ran (\d+) test/);
  const tests = ranMatch ? Number(ranMatch[1]) : 0;
  const timedOut = run.error?.code === 'ETIMEDOUT';
  const ok = run.status === 0 && tests > 0 && !timedOut;
  results.push({
    app: name,
    ok,
    tests,
    durationMs: Date.now() - started,
    ...(ok
      ? {}
      : {
          error: timedOut
            ? `timed out after ${TIMEOUT_MS}ms`
            : `exit ${run.status ?? 'unknown'}`,
          outputTail: out.trim().split('\n').slice(-25).join('\n'),
        }),
  });
}

const failed = results.filter((r) => !r.ok);
const totalTests = results.reduce((sum, r) => sum + r.tests, 0);
if (asJson) {
  console.log(JSON.stringify({ python, apps: results.length, totalTests, failed: failed.length, results }, null, 2));
} else {
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.app} (${r.tests} tests${r.durationMs ? `, ${r.durationMs}ms` : ''})${r.error ? ` — ${r.error}` : ''}`);
    if (!r.ok && r.outputTail) console.log(r.outputTail.replace(/^/gm, '    '));
  }
  console.log(
    `applications: ${results.length - failed.length}/${results.length} apps passed, ${totalTests} Python tests total`,
  );
}
process.exit(failed.length > 0 ? 1 : 0);
