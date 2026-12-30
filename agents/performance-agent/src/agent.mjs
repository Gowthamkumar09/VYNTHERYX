import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { performanceRemediation } from '../../_shared/remediation.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

/** Below this many samples the agent refuses a verdict (see analyzePerformance). */
export const DEFAULT_MIN_SAMPLES = 5;

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Latency stats for one sample set. Existing shape
 * { count, p50, p95, p99, max } is preserved; min/mean/stddev/outliers are
 * additive. stddev is the population stddev of the observed samples.
 * Outliers use the Tukey IQR fence (outside Q1-1.5*IQR .. Q3+1.5*IQR),
 * with quartiles taken by the same index method as the percentiles.
 */
export function computeTelemetryStats(samples) {
  const sorted = (Array.isArray(samples) ? [...samples] : [])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (sorted.length === 0) {
    return {
      count: 0, p50: 0, p95: 0, p99: 0, max: 0,
      min: 0, mean: 0, stddev: 0, outliers: [], outlierCount: 0,
    };
  }
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const variance = sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / sorted.length;
  const q1 = pct(25);
  const q3 = pct(75);
  const iqr = q3 - q1;
  const outliers = sorted.filter((v) => v < q1 - 1.5 * iqr || v > q3 + 1.5 * iqr);
  return {
    count: sorted.length,
    p50: pct(50),
    p95: pct(95),
    p99: pct(99),
    max: sorted[sorted.length - 1],
    min: sorted[0],
    mean: round3(mean),
    stddev: round3(Math.sqrt(variance)),
    outliers,
    outlierCount: outliers.length,
  };
}

function normaliseBudget(budget) {
  if (Number.isFinite(budget)) return { p95: budget };
  if (!budget || typeof budget !== 'object') return null;
  const out = {};
  for (const metric of ['p50', 'p95', 'p99', 'mean', 'max']) {
    const value = budget[metric] ?? budget[`${metric}Ms`];
    if (Number.isFinite(value)) out[metric] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normaliseMinSamples(value, fallback) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function assessSource(label, samples, { minSamples, budget }) {
  const telemetry = computeTelemetryStats(samples);
  if (telemetry.count < minSamples) {
    // Refusal, not a pass: too few samples to judge, budget or not.
    return {
      label,
      verdict: 'insufficient-data',
      reason: `only ${telemetry.count} sample(s); need at least ${minSamples} before a verdict`,
      budgetCheck: null,
      telemetry,
    };
  }
  const limits = normaliseBudget(budget);
  if (!limits) {
    return {
      label,
      verdict: 'measured',
      reason: 'no budget supplied; reporting measurements only',
      budgetCheck: null,
      telemetry,
    };
  }
  const breaches = Object.entries(limits)
    .filter(([metric, limit]) => telemetry[metric] > limit)
    .map(([metric, limit]) => ({ metric, value: telemetry[metric], budgetMs: limit }));
  return {
    label,
    verdict: breaches.length > 0 ? 'over-budget' : 'within-budget',
    reason: breaches.length > 0
      ? breaches.map((b) => `${b.metric} ${b.value}ms exceeds budget ${b.budgetMs}ms`).join('; ')
      : 'all budgeted metrics within budget',
    budgetCheck: { budget: limits, breaches, withinBudget: breaches.length === 0 },
    telemetry,
  };
}

// A thin source must not poison the verdict when other sources measured
// fine: insufficient-data wins only when nothing could be measured.
const VERDICT_PRECEDENCE = ['over-budget', 'measured', 'within-budget', 'insufficient-data'];

/**
 * Analyse labelled sample sources, e.g.
 *   { sources: [{ label: 'patch-attempt durationMs', samples: [...] },
 *               { label: 'agent sweep latencies', samples: [...] }],
 *     budgetMs: 500, minSamples: 5 }
 * Sources are reported separately — unlike measurements are never silently
 * pooled into a per-source verdict. Legacy `latenciesMs` still works: alone
 * it becomes one source labelled `sourceLabel` (default 'latenciesMs');
 * alongside `sources` it only sets the top-level `telemetry` field.
 * With only `sources`, top-level `telemetry` aggregates all their samples.
 * `budgetMs` is a p95 budget; `budget` may set p50/p95/p99/mean/max limits.
 * No budget is invented: without one the verdict is 'measured', not a pass.
 */
export function analyzePerformance(input = {}) {
  const minSamples = normaliseMinSamples(input.minSamples, DEFAULT_MIN_SAMPLES);
  const budget = input.budget ?? input.budgetMs;
  const rawSources = Array.isArray(input.sources)
    ? input.sources.filter((s) => s && typeof s === 'object')
    : [];
  const sources = rawSources.length > 0
    ? rawSources.map((s, i) => assessSource(
      String(s.label ?? s.source ?? s.name ?? `source-${i + 1}`),
      s.samples ?? s.latenciesMs ?? s.values ?? [],
      {
        minSamples: normaliseMinSamples(s.minSamples, minSamples),
        budget: s.budget ?? s.budgetMs ?? budget,
      },
    ))
    : [assessSource(
      String(input.sourceLabel ?? 'latenciesMs'),
      Array.isArray(input.latenciesMs) ? input.latenciesMs : [],
      { minSamples, budget },
    )];
  const telemetry = Array.isArray(input.latenciesMs)
    ? computeTelemetryStats(input.latenciesMs)
    : computeTelemetryStats(rawSources.flatMap((s) => s.samples ?? s.latenciesMs ?? s.values ?? []));
  const verdict = VERDICT_PRECEDENCE.find((v) => sources.some((s) => s.verdict === v))
    ?? 'insufficient-data';
  return { verdict, telemetry, sources, minSamples };
}

export async function runAgent(input = {}) {
  const { verdict, telemetry, sources, minSamples } = analyzePerformance(input);
  const result = { status: 'completed', verdict, telemetry, sources, minSamples };
  if (input.fix) result.fix = performanceRemediation({ verdict, telemetry, sources, minSamples }, input.baseline ? analyzePerformance(input.baseline) : null);
  return result;
}
