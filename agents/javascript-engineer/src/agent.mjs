import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

export function validateNodePackageJson(pkg) {
  const warnings = [];
  if (pkg.type !== 'module') warnings.push('Prefer "type": "module" for Node 24 ESM.');
  if (!pkg.scripts || !pkg.scripts.test) warnings.push('Package should declare a "test" script.');
  return { ok: warnings.length === 0, warnings };
}

export async function runAgent(input = {}) {
  if (input.file && fs.existsSync(input.file)) {
    await execFileAsync(process.execPath, ['--check', input.file], { timeout: 10000 });
    return { status: 'completed', file: input.file, syntaxOk: true };
  }
  return { status: 'completed', packageAudit: validateNodePackageJson(input.pkg || { type: 'module', scripts: { test: 'node --test' } }) };
}
