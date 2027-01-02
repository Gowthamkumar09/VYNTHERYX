#!/usr/bin/env node
/**
 * Runs every registered agent's tests: agents/<agent>/test/*.test.mjs
 * (plus agents/_shared/test/*.test.mjs).
 *
 * Each agent's suite runs with cwd set to that agent's directory, because
 * some agent tests resolve fixtures relative to their own folder and fail
 * when launched from the repo root. Only directories with a manifest.json
 * count as registered agents (plus _shared); stray folders without one are
 * not part of the 25-agent registry and are skipped loudly, not silently.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentsDir = path.join(root, 'agents');

/** Per-suite timeout (VY-012): a hung agent test must fail, not hang CI. */
export const DEFAULT_AGENT_TEST_TIMEOUT_MS = 180_000;
export function agentTestTimeoutMs(env = process.env) {
  const raw = Number(env.VYNTHERYX_AGENT_TEST_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 100
    ? Math.min(raw, 30 * 60_000)
    : DEFAULT_AGENT_TEST_TIMEOUT_MS;
}

/**
 * Run one suite with a hard timeout. On timeout the whole process
 * group is killed (node --test spawns children), and the result
 * names the timeout instead of looking like an ordinary failure.
 */
export function runAgentSuite({ cwd, testFiles, timeoutMs = agentTestTimeoutMs() }) {
  const res = spawnSync(
    process.execPath,
    ['--test', ...testFiles.map((f) => path.join('test', f))],
    {
      cwd,
      stdio: 'inherit',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      detached: process.platform !== 'win32',
      // A suite launched from inside another node --test run must not
      // inherit the recursion guard, or it silently skips its files.
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    },
  );
  const timedOut =
    res.error?.code === 'ETIMEDOUT' || (res.signal === 'SIGKILL' && res.status === null);
  if (timedOut && process.platform !== 'win32' && res.pid) {
    try { process.kill(-res.pid, 'SIGKILL'); } catch { /* group already gone */ }
  }
  return { status: res.status, signal: res.signal, error: res.error, timedOut, timeoutMs };
}

function main() {

const entries = fs
  .readdirSync(agentsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

let failures = 0;
let suites = 0;
let files = 0;
const QUARANTINED = new Set([
  'ai_ml', 'ai_ml_engineer', 'aiml-engineer', 'backend',
  'cpp', 'database_engineer', 'exampleAgent', 'frontend',
]);
const registeredCount = entries.filter(
  (n) => n !== '_shared' && fs.existsSync(path.join(agentsDir, n, 'manifest.json')),
).length;
if (registeredCount !== 25) {
  console.log(`FAIL registry: expected 25 registered agents, found ${registeredCount}`);
  failures += 1;
}
for (const name of entries) {
  if (name === '_shared') continue;
  const hasManifest = fs.existsSync(path.join(agentsDir, name, 'manifest.json'));
  if (!hasManifest && !QUARANTINED.has(name)) {
    console.log(`FAIL registry: agents/${name} has no manifest.json and is not quarantined (new stray folder)`);
    failures += 1;
  }
  if (hasManifest && QUARANTINED.has(name)) {
    console.log(`FAIL registry: agents/${name} is quarantined but now has a manifest; register it properly or remove it`);
    failures += 1;
  }
}

for (const name of entries) {
  const dir = path.join(agentsDir, name);
  const registered =
    name === '_shared' || fs.existsSync(path.join(dir, 'manifest.json'));
  const testDir = path.join(dir, 'test');
  const testFiles = fs.existsSync(testDir)
    ? fs
        .readdirSync(testDir)
        .filter((f) => f.endsWith('.test.mjs'))
        .sort()
    : [];
  if (!registered) {
    if (testFiles.length > 0) {
      console.log(
        `skip agents/${name}: no manifest.json (not a registered agent), ${testFiles.length} test file(s) not run`,
      );
    }
    continue;
  }
  if (testFiles.length === 0) {
    console.log(`FAIL agents/${name}: registered agent has no test files`);
    failures += 1;
    continue;
  }
  suites += 1;
  files += testFiles.length;
  console.log(`\n=== agents/${name} (${testFiles.join(', ')}) ===`);
  const res = runAgentSuite({ cwd: dir, testFiles });
  if (res.timedOut) {
    console.log(`FAIL agents/${name}: timed out after ${res.timeoutMs}ms (signal ${res.signal ?? 'SIGKILL'}); suite killed`);
    failures += 1;
  } else if (res.error) {
    console.log(`FAIL agents/${name}: runner error ${res.error.message}`);
    failures += 1;
  } else if (res.status !== 0) failures += 1;
}

console.log(
  `\nagent tests: ${suites} suite(s), ${files} file(s), ${failures} failing suite(s)`,
);
process.exit(failures === 0 && suites > 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
