import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const RULES = [
  { id: 'google-api-key', severity: 'critical', re: /AIza[0-9A-Za-z\-_]{30,}/ },
  { id: 'github-pat', severity: 'critical', re: /(ghp_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { id: 'openai-key', severity: 'critical', re: /\bsk-[A-Za-z0-9]{20,}/ },
  { id: 'private-key', severity: 'critical', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'eval-usage', severity: 'medium', re: /\beval\s*\(/ },
];

export function auditSecurityText(text) {
  const findings = [];
  for (const r of RULES) {
    if (r.re.test(text)) findings.push({ rule: r.id, severity: r.severity });
  }
  return findings;
}

export async function runAgent(input = {}) {
  if (input.text) {
    const findings = auditSecurityText(input.text);
    return { status: findings.some((f) => f.severity === 'critical') ? 'failed' : 'completed', findings };
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  for (const full of walkSourceFiles(targetDir, /\.(m?js|ts|py|java|json|md|yml)$/)) {
    for (const f of auditSecurityText(fs.readFileSync(full, 'utf8'))) {
      findings.push({ file: path.relative(targetDir, full), ...f });
    }
  }
  return { status: findings.some((f) => f.severity === 'critical') ? 'failed' : 'completed', findings };
}
