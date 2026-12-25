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
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentsDir = path.join(root, 'agents');

const entries = fs
  .readdirSync(agentsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

let failures = 0;
let suites = 0;
let files = 0;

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
  if (testFiles.length === 0) continue;
  suites += 1;
  files += testFiles.length;
  console.log(`\n=== agents/${name} (${testFiles.join(', ')}) ===`);
  const res = spawnSync(
    process.execPath,
    ['--test', ...testFiles.map((f) => path.join('test', f))],
    { cwd: dir, stdio: 'inherit' },
  );
  if (res.status !== 0) failures += 1;
}

console.log(
  `\nagent tests: ${suites} suite(s), ${files} file(s), ${failures} failing suite(s)`,
);
process.exit(failures === 0 && suites > 0 ? 0 : 1);
