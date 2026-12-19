import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function scoreOpportunityMatrix(m = {}) {
  const impact = Math.min(100, Math.max(0, Number(m.impact ?? 70)));
  const frequency = Math.min(100, Math.max(0, Number(m.frequency ?? 65)));
  const severity = Math.min(100, Math.max(0, Number(m.severity ?? 65)));
  const feasibility = Math.min(100, Math.max(0, Number(m.feasibility ?? 75)));
  const complexityPenalty = Math.min(100, Math.max(0, Number(m.complexity ?? 35))) * 0.2;
  const riskPenalty = Math.min(100, Math.max(0, Number(m.securityRisk ?? 15))) * 0.15;
  const raw = impact * 0.3 + frequency * 0.2 + severity * 0.2 + feasibility * 0.3 - complexityPenalty - riskPenalty;
  const overallScore = Math.max(0, Math.min(100, Math.round(raw)));
  const verdict = feasibility < 35 ? 'reject' : overallScore >= 65 ? 'build' : 'research_further';
  return { overallScore, verdict };
}

export async function runAgent(input = {}) {
  return { status: 'completed', ...scoreOpportunityMatrix(input) };
}
