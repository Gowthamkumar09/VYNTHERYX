import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function auditCSource(code) {
  const hazards = [];
  if (/\bgets\s*\(/.test(code)) hazards.push('Unsafe gets() call — use fgets()');
  if (/\bstrcpy\s*\(/.test(code)) hazards.push('Unbounded strcpy() call — use strncpy/snprintf');
  if (/\bsprintf\s*\(/.test(code)) hazards.push('Unbounded sprintf() call — use snprintf()');
  const hasMain = /int\s+main\s*\(/.test(code);
  return { safe: hazards.length === 0, hazards, hasMain };
}

export async function runAgent(input = {}) {
  if (input.sourceFile && fs.existsSync(input.sourceFile)) {
    const code = fs.readFileSync(input.sourceFile, 'utf8');
    const audit = auditCSource(code);
    if (input.compile) {
      try {
        await execFileAsync('gcc', ['-fsyntax-only', '-Wall', input.sourceFile], { timeout: 15000 });
        return { status: 'completed', audit, compiled: true };
      } catch (err) {
        return { status: 'failed', audit, compiled: false, error: err.stderr || err.message };
      }
    }
    return { status: 'completed', audit };
  }
  return { status: 'completed', audit: auditCSource(input.code || '#include <stdio.h>\nint main(void) { return 0; }') };
}
