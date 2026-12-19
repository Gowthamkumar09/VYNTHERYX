import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditCiWorkflow(yaml) {
  const issues = [];
  if (!/on:\s*/m.test(yaml)) issues.push('Missing workflow trigger block');
  if (!/actions\/checkout@v4/.test(yaml)) issues.push('Prefer pinned actions/checkout@v4');
  if (/cron:\s*['"]30\s+0\s+\*\s+\*\s+\*['"]/.test(yaml) === false && /daily/i.test(yaml)) {
    issues.push('Daily 06:00 AM IST workflow should schedule cron "30 0 * * *" UTC.');
  }
  return { valid: issues.length === 0, issues };
}

export async function runAgent(input = {}) {
  return { status: 'completed', audit: auditCiWorkflow(input.yaml || 'on:\n  push:\njobs:\n  t:\n    steps:\n      - uses: actions/checkout@v4') };
}
