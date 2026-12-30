import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function auditPythonCode(code) {
  const findings = [];
  if (/\beval\s*\(|\bexec\s*\(/.test(code)) findings.push('Avoid dynamic eval()/exec() on untrusted strings.');
  if (/pickle\.loads?\s*\(/.test(code)) findings.push('Avoid unsafe pickle deserialization; prefer json.');
  const hasTests = /import\s+unittest|def\s+test_/.test(code);
  return { ok: findings.length === 0, findings, hasTests };
}

export async function runAgent(input = {}) {
  if (input.file && fs.existsSync(input.file)) {
    const audit = auditPythonCode(fs.readFileSync(input.file, 'utf8'));
    let lastErr;
    for (const interpreter of ['python3', 'python']) {
      try {
        await execFileAsync(interpreter, ['-m', 'py_compile', input.file], { timeout: 15000 });
        return { status: 'completed', audit, compiled: true, interpreter };
      } catch (err) {
        lastErr = err;
        if (err.code !== 'ENOENT') break; // real compile error, not missing binary
      }
    }
    return { status: 'failed', audit, compiled: false, error: lastErr.stderr || lastErr.message };
  }
  return { status: 'completed', audit: auditPythonCode(input.code || '') };
}
