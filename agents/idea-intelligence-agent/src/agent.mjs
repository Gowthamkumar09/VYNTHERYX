import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function jaccardSimilarity(a, b) {
  const tok = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2));
  const sa = tok(a);
  const sb = tok(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function evaluateOpportunityNovelty(candidate, existingTitles = []) {
  let maxSim = 0;
  let closestMatch = null;
  for (const title of existingTitles) {
    const sim = jaccardSimilarity(candidate, title);
    if (sim > maxSim) { maxSim = sim; closestMatch = title; }
  }
  const uniquenessScore = Math.round((1 - maxSim) * 100);
  return { duplicate: maxSim >= 0.65, maxSimilarity: Number(maxSim.toFixed(3)), closestMatch, uniquenessScore };
}

export async function runAgent(input = {}) {
  const candidate = String(input.problem || input.title || 'Automated accessibility CI auditor');
  const existing = Array.isArray(input.existingTitles) ? input.existingTitles : [];
  return { status: 'completed', candidate, ...evaluateOpportunityNovelty(candidate, existing) };
}
