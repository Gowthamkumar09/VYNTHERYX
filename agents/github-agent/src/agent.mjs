import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function isValidConventionalCommit(msg) {
  return /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|security)(\([a-z0-9\-_]+\))?!?:\s+.+/.test(String(msg || '').trim());
}

export async function runAgent(input = {}) {
  const cwd = input.targetDir || process.cwd();
  const branch = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).then((r) => r.stdout.trim()).catch(() => 'unknown');
  const status = await execFileAsync('git', ['status', '--short'], { cwd }).then((r) => r.stdout.trim()).catch(() => '');
  const commitValid = input.commitMessage ? isValidConventionalCommit(input.commitMessage) : true;
  return { status: commitValid ? 'completed' : 'failed', branch, dirtyFiles: status ? status.split('\n').length : 0, commitValid };
}
