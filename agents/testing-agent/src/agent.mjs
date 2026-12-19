import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function discoverTests(rootDir) {
  return walkSourceFiles(rootDir, /\.test\.(m?js)$/);
}

export async function runAgent(input = {}) {
  const rootDir = path.resolve(input.targetDir || process.cwd());
  const tests = discoverTests(rootDir);
  if (tests.length === 0) return { status: 'completed', testFiles: 0, passed: false, output: 'No test files found.' };
  if (input.dryRun) return { status: 'completed', testFiles: tests.length, files: tests };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, ['--test', ...tests], { cwd: rootDir, timeout: 30000 });
    return { status: 'completed', testFiles: tests.length, passed: true, output: (stdout + '\n' + stderr).trim() };
  } catch (err) {
    return { status: 'failed', testFiles: tests.length, passed: false, output: String(err.stdout || err.message) };
  }
}
