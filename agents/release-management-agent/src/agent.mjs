import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function computeNextSemver(currentVersion = '1.0.0', commits = []) {
  const parts = String(currentVersion).replace(/^v/, '').split('.').map(Number);
  let [maj, min, pat] = [parts[0] || 1, parts[1] || 0, parts[2] || 0];
  let bump = 'none';
  for (const msg of commits) {
    if (/BREAKING CHANGE|^[a-z]+(([^)]+))?!:/m.test(msg)) { maj++; min = 0; pat = 0; bump = 'major'; break; }
    if (/^feat(([^)]+))?:/i.test(msg)) bump = bump === 'major' ? 'major' : 'minor';
    else if (/^(fix|perf|security)(([^)]+))?:/i.test(msg) && bump === 'none') bump = 'patch';
  }
  if (bump === 'minor') { min++; pat = 0; }
  else if (bump === 'patch') { pat++; }
  return { currentVersion, nextVersion: `${maj}.${min}.${pat}`, bump };
}

export async function runAgent(input = {}) {
  return { status: 'completed', ...computeNextSemver(input.currentVersion || '1.0.0', input.commits || ['feat: add global intelligence']) };
}
