import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixRefusalOnly } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// Evidence-weighted opportunity scoring. The original weighted formula and
// verdict thresholds are preserved exactly; evidence, confidence, sensitivity
// and assumptions are reported alongside instead of silently changing them.

const FACTORS = [
  { key: 'impact', weight: 0.3, fallback: 0 },
  { key: 'frequency', weight: 0.2, fallback: 0 },
  { key: 'severity', weight: 0.2, fallback: 0 },
  { key: 'feasibility', weight: 0.3, fallback: 0 },
  { key: 'complexity', weight: -0.2, fallback: 35 },
  { key: 'securityRisk', weight: -0.15, fallback: 15 },
];
const clamp100 = (v) => Math.min(100, Math.max(0, Number(v)));

function scoreWith(values) {
  const raw = FACTORS.reduce((sum, f) => sum + clamp100(values[f.key]) * f.weight, 0);
  const overallScore = Math.max(0, Math.min(100, Math.round(raw)));
  const verdict = clamp100(values.feasibility) < 35 ? 'reject' : overallScore >= 65 ? 'build' : 'research_further';
  return { overallScore, verdict };
}

// Confidence is a pure function of how much evidence was supplied — with no
// evidence it is 0/"none", never a plausible-looking default.
function confidenceFromEvidence(count) {
  if (count <= 0) return { level: 'none', value: 0 };
  if (count === 1) return { level: 'low', value: 0.25 };
  if (count <= 3) return { level: 'medium', value: 0.5 };
  if (count <= 6) return { level: 'high', value: 0.75 };
  return { level: 'very_high', value: 0.9 };
}

function normaliseEvidence(m) {
  const items = [];
  if (Array.isArray(m.evidence)) {
    for (const entry of m.evidence) {
      if (typeof entry === 'string') items.push({ note: entry });
      else if (entry && typeof entry === 'object') items.push(entry);
    }
  }
  // evidenceCount alone (no items) still counts toward confidence, but cannot
  // contribute to the evidence-weighted score because it carries no scores.
  const declared = Number(m.evidenceCount);
  const count = items.length || (Number.isFinite(declared) && declared > 0 ? Math.floor(declared) : 0);
  return { items, count };
}

export function scoreOpportunityMatrix(m = {}) {
  const assumptions = [];
  const values = {};
  for (const f of FACTORS) {
    if (m[f.key] === undefined || m[f.key] === null || !Number.isFinite(Number(m[f.key]))) {
      values[f.key] = f.fallback;
      assumptions.push(`${f.key} not supplied; assumed ${f.fallback} (original default).`);
    } else {
      values[f.key] = clamp100(m[f.key]);
      if (values[f.key] !== Number(m[f.key])) assumptions.push(`${f.key}=${m[f.key]} clamped to ${values[f.key]} (0-100 scale).`);
    }
  }
  assumptions.push('Verdict thresholds: feasibility < 35 rejects outright; score >= 65 builds; otherwise research_further.');
  assumptions.push('Factor weights: impact .30, frequency .20, severity .20, feasibility .30, complexity -.20, securityRisk -.15.');

  const { overallScore, verdict } = scoreWith(values);
  const contributions = Object.fromEntries(
    FACTORS.map((f) => [f.key, Math.round(values[f.key] * f.weight * 100) / 100]),
  );

  // Evidence-weighted score: only evidence items carrying a numeric score
  // participate, weighted by item.weight (default 1, stated in assumptions).
  const { items, count: evidenceCount } = normaliseEvidence(m);
  const scored = items.filter((e) => Number.isFinite(Number(e.score)));
  let evidenceWeightedScore = null;
  if (scored.length) {
    let weightSum = 0;
    let total = 0;
    for (const e of scored) {
      const w = Number.isFinite(Number(e.weight)) && Number(e.weight) > 0 ? Number(e.weight) : 1;
      weightSum += w;
      total += clamp100(e.score) * w;
    }
    evidenceWeightedScore = Math.round((total / weightSum) * 10) / 10;
    if (scored.some((e) => e.weight === undefined)) assumptions.push('Evidence items without a weight counted with weight 1.');
  } else if (evidenceCount > 0) {
    assumptions.push('Evidence was counted for confidence but carried no numeric scores, so no evidence-weighted score was computed.');
  }
  const confidence = confidenceFromEvidence(evidenceCount);
  if (evidenceCount === 0) assumptions.push('No evidence supplied; confidence is none and the verdict rests on the factor guesses alone.');

  // Sensitivity: smallest single-factor change (1..100, either direction,
  // staying in 0-100) that flips the verdict, per factor. null = no single
  // change to that factor can flip it.
  const sensitivity = FACTORS.map((f) => {
    let flip = null;
    for (let delta = 1; delta <= 100 && !flip; delta += 1) {
      for (const direction of [1, -1]) {
        const next = values[f.key] + direction * delta;
        if (next < 0 || next > 100) continue;
        const trial = scoreWith({ ...values, [f.key]: next });
        if (trial.verdict !== verdict) {
          flip = { delta: direction * delta, toValue: next, flipsTo: trial.verdict, scoreAtFlip: trial.overallScore };
          break;
        }
      }
    }
    return { factor: f.key, currentValue: values[f.key], weight: f.weight, flip };
  });
  const flippable = sensitivity.filter((s) => s.flip).sort((a, b) => Math.abs(a.flip.delta) - Math.abs(b.flip.delta));
  const mostSensitiveFactor = flippable.length
    ? { factor: flippable[0].factor, delta: flippable[0].flip.delta, flipsTo: flippable[0].flip.flipsTo }
    : null;

  return {
    overallScore,
    verdict,
    contributions,
    evidenceCount,
    evidenceWeightedScore,
    confidence,
    sensitivity,
    mostSensitiveFactor,
    assumptions,
  };
}

export async function runAgent(input = {}) {
  const result = { status: 'completed', ...scoreOpportunityMatrix(input) };
  if (input.fix) result.fix = autofixRefusalOnly('product-strategist');
  return result;
}
