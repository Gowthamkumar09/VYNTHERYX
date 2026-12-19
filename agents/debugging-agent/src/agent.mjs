import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function parseStackTrace(trace) {
  const frames = [];
  for (const line of String(trace || '').split('\n')) {
    const m = line.match(/\(([^():]+):(\d+):(\d+)\)/) || line.match(/at\s+([^():\s]+):(\d+):(\d+)/);
    if (m) frames.push({ file: m[1], line: Number(m[2]), column: Number(m[3]) });
  }
  return frames;
}

export async function runAgent(input = {}) {
  const file = input.file;
  const frames = input.stackTrace ? parseStackTrace(input.stackTrace) : [];
  if (!file) return { status: 'completed', frames };
  try {
    await execFileAsync(process.execPath, ['--check', file], { timeout: 10000 });
    return { status: 'completed', file, syntaxOk: true, frames };
  } catch (err) {
    return { status: 'failed', file, syntaxOk: false, error: String(err.stderr || err.message), frames };
  }
}
