import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

// #14: strict filename allowlist — no traversal, shell metacharacters,
// whitespace, or leading dash (option injection). Compilation always uses
// execFile with an argument array, never a shell string.
export function validateSourceFilename(file) {
  if (typeof file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*\.(c|h)$/.test(file)
      || file.includes('..') || file.includes('//') || file.startsWith('/')) {
    throw new Error(`Invalid C source filename: ${JSON.stringify(file)}`);
  }
  return file;
}

export function auditCSource(code) {
  const hazards = [];
  if (/\bgets\s*\(/.test(code)) hazards.push('Unsafe gets() call — use fgets()');
  if (/\bstrcpy\s*\(/.test(code)) hazards.push('Unbounded strcpy() call — use strncpy/snprintf');
  if (/\bsprintf\s*\(/.test(code)) hazards.push('Unbounded sprintf() call — use snprintf()');
  const hasMain = /int\s+main\s*\(/.test(code);
  return { safe: hazards.length === 0, hazards, hasMain };
}

export async function runAgent(input = {}) {
  if (input.sourceFile) validateSourceFilename(input.sourceFile);
  if (input.sourceFile && fs.existsSync(input.sourceFile)) {
    const code = fs.readFileSync(input.sourceFile, 'utf8');
    const audit = auditCSource(code);
    if (input.compile) {
      try {
        await execFileAsync('gcc', ['-fsyntax-only', '-Wall', '--', input.sourceFile], { timeout: 15000, shell: false });
        return { status: 'completed', audit, compiled: true };
      } catch (err) {
        return { status: 'failed', audit, compiled: false, error: err.stderr || err.message };
      }
    }
    return { status: 'completed', audit };
  }
  return { status: 'completed', audit: auditCSource(input.code || '#include <stdio.h>\nint main(void) { return 0; }') };
}
