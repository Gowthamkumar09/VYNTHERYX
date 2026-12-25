import { execFileSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, unlinkSync } from 'fs';

// Resolve __dirname for an ES‑module.
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Paths relative to this test file.
const agentRoot = resolve(__dirname, '..'); // agents/ai_ml
const cachePath = resolve(agentRoot, '.manifestCache.json');
const cliPath = resolve(agentRoot, 'src', 'cli.mjs');

// Ensure a clean state before the test runs.
if (existsSync(cachePath)) {
  unlinkSync(cachePath);
}

function runCli() {
  // Execute the CLI in a fresh Node process.
  return execFileSync('node', [cliPath], { encoding: 'utf-8' });
}

// First run – should load a fresh manifest.
const firstOutput = runCli();
if (!firstOutput.includes('manifest loaded fresh')) {
  throw new Error('Expected first run to load a fresh manifest, but got: ' + firstOutput);
}

// Second run – should hit the persisted cache.
const secondOutput = runCli();
if (!secondOutput.includes('manifest loaded from cache')) {
  throw new Error('Expected second run to load manifest from cache, but got: ' + secondOutput);
}

console.log('Integration test for manifest caching passed.');
