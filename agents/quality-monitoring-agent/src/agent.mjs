import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const SECRET_RULES = [
  { name: 'google-api-key', re: /AIza[0-9A-Za-z\-_]{30,}/ },
  { name: 'github-pat', re: /(ghp_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export function scanTextForSecrets(text) {
  const matches = [];
  for (const r of SECRET_RULES) if (r.re.test(text)) matches.push(r.name);
  return matches;
}

export async function runAgent(input = {}) {
  if (input.text) {
    const leaks = scanTextForSecrets(input.text);
    return { status: leaks.length === 0 ? 'completed' : 'failed', leaks };
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  for (const full of walkSourceFiles(targetDir, /\.(m?js|ts|json|md|yml)$/)) {
    const leaks = scanTextForSecrets(fs.readFileSync(full, 'utf8'));
    if (leaks.length) findings.push({ file: path.relative(targetDir, full), leaks });
  }
  return { status: findings.length === 0 ? 'completed' : 'failed', findings };
}
