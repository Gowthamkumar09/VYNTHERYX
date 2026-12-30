import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixRefusalOnly } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function tokenizeIdea(s) {
  return new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/).filter((w) => w.length >= 2));
}

/**
 * Token overlap between two titles: Jaccard (shared / union) plus
 * containment (shared / smaller set). Containment catches the case Jaccard
 * misses — a short existing title fully contained in a longer candidate.
 */
export function tokenOverlap(a, b) {
  const sa = tokenizeIdea(a);
  const sb = tokenizeIdea(b);
  const sharedTokens = [...sa].filter((t) => sb.has(t)).sort();
  if (sa.size === 0 || sb.size === 0) {
    return { jaccard: 0, containment: 0, sharedTokens, candidateTokens: sa.size, existingTokens: sb.size };
  }
  return {
    jaccard: sharedTokens.length / (sa.size + sb.size - sharedTokens.length),
    containment: sharedTokens.length / Math.min(sa.size, sb.size),
    sharedTokens,
    candidateTokens: sa.size,
    existingTokens: sb.size,
  };
}

export function jaccardSimilarity(a, b) {
  return tokenOverlap(a, b).jaccard;
}

// Verdict thresholds over (jaccard, containment). Containment only counts
// toward "duplicate" when the smaller title has >= 3 tokens, so a 1-2 word
// title cannot single-handedly condemn a candidate.
export const NOVELTY_THRESHOLDS = {
  duplicate: { jaccard: 0.65, containment: 0.9 },
  likelyDuplicate: { jaccard: 0.45, containment: 0.75 },
  related: { jaccard: 0.2, containment: 0.4 },
};

function verdictFor({ jaccard, containment, candidateTokens, existingTokens }) {
  const containmentCounts = Math.min(candidateTokens, existingTokens) >= 3;
  const hit = (t) => jaccard >= t.jaccard || (containmentCounts && containment >= t.containment);
  if (hit(NOVELTY_THRESHOLDS.duplicate)) return 'duplicate';
  if (hit(NOVELTY_THRESHOLDS.likelyDuplicate)) return 'likely-duplicate';
  if (hit(NOVELTY_THRESHOLDS.related)) return 'related';
  return 'novel';
}

export function evaluateOpportunityNovelty(candidate, existingTitles = []) {
  const matches = (existingTitles || []).map((title) => {
    const overlap = tokenOverlap(candidate, title);
    return {
      title,
      jaccard: Number(overlap.jaccard.toFixed(3)),
      containment: Number(overlap.containment.toFixed(3)),
      sharedTokens: overlap.sharedTokens,
      verdict: verdictFor(overlap),
    };
  }).sort((a, b) => (b.jaccard + b.containment) - (a.jaccard + a.containment));

  const closest = matches[0] || null;
  const maxSim = closest ? closest.jaccard : 0;
  const uniquenessScore = Math.round((1 - maxSim) * 100);
  const verdict = tokenizeIdea(candidate).size === 0
    ? 'insufficient-input'
    : (closest ? closest.verdict : 'novel');
  return {
    duplicate: verdict === 'duplicate',
    verdict,
    maxSimilarity: Number(maxSim.toFixed(3)),
    containment: closest ? closest.containment : 0,
    sharedTokens: closest ? closest.sharedTokens : [],
    closestMatch: closest ? closest.title : null,
    uniquenessScore,
    matches: matches.slice(0, 3),
  };
}

export async function runAgent(input = {}) {
  const candidate = String(input.problem || input.title || '');
  const existing = Array.isArray(input.existingTitles) ? input.existingTitles : [];
  const result = { status: 'completed', candidate, ...evaluateOpportunityNovelty(candidate, existing) };
  if (input.fix) result.fix = autofixRefusalOnly('idea-intelligence-agent');
  return result;
}
