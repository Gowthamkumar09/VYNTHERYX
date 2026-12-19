import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function computeTelemetryStats(samples) {
  const sorted = [...samples].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  return { count: sorted.length, p50: pct(50), p95: pct(95), p99: pct(99), max: sorted[sorted.length - 1] };
}

export async function runAgent(input = {}) {
  const samples = Array.isArray(input.latenciesMs) ? input.latenciesMs : [12, 18, 25, 14, 42];
  return { status: 'completed', telemetry: computeTelemetryStats(samples) };
}
