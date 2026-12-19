import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditDockerfile(content) {
  const issues = [];
  if (!/^FROM\s+/m.test(content)) issues.push('Missing FROM base image');
  if (!/EXPOSE\s+\d+/m.test(content)) issues.push('Missing EXPOSE port declaration');
  if (!/HEALTHCHECK/m.test(content)) issues.push('Missing HEALTHCHECK instruction');
  return { ready: issues.length === 0, issues };
}

export async function runAgent(input = {}) {
  if (input.dockerfile) return { status: 'completed', audit: auditDockerfile(input.dockerfile) };
  if (input.healthUrl) {
    const t0 = Date.now();
    const res = await fetch(input.healthUrl);
    return { status: res.ok ? 'completed' : 'failed', httpStatus: res.status, latencyMs: Date.now() - t0 };
  }
  return { status: 'completed', message: 'Provide dockerfile or healthUrl to verify.' };
}
