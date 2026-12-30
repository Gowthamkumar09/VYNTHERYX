import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DEFAULT_MODEL_DIR =
  process.env.VYNTHERYX_MODEL_DIR || process.env.VYNTRIX_MODEL_DIR || path.join(AGENT_DIR, 'models');
export const MAX_MODEL_BYTES = 5 * 1024 * 1024;

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixExperimentConfig, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

/**
 * Bounded LRU cache with TTL. Bot-added caches must declare a size cap and
 * expiry (enforced by the patch guardrails); this is the reference shape.
 */
export function createBoundedCache({ maxEntries = 16, ttlMs = 60_000 } = {}) {
  const entries = new Map();
  return {
    get(key, now = Date.now()) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (now - hit.storedAt > ttlMs) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key); // refresh LRU order
      entries.set(key, hit);
      return hit.value;
    },
    set(key, value, now = Date.now()) {
      entries.delete(key);
      entries.set(key, { value, storedAt: now });
      while (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value); // evict oldest
      }
    },
    get size() {
      return entries.size;
    },
  };
}

const modelCache = createBoundedCache({ maxEntries: 8, ttlMs: 60_000 });

/**
 * Load model metadata from inside the allowed model directory only.
 * Arbitrary paths are rejected and file contents are never returned to
 * callers (which could be untrusted input) — only name/size/hash.
 */
export async function loadModel(modelPath, { allowedDir = DEFAULT_MODEL_DIR } = {}) {
  if (!modelPath || typeof modelPath !== 'string' || modelPath.includes('\0')) {
    throw new Error('modelPath is required to load a model');
  }
  const root = path.resolve(allowedDir);
  const resolved = path.resolve(root, modelPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('modelPath must stay inside the allowed model directory');
  }
  const cached = modelCache.get(resolved);
  if (cached) return cached;
  const info = await stat(resolved);
  if (!info.isFile()) throw new Error('modelPath is not a file');
  if (info.size > MAX_MODEL_BYTES) {
    throw new Error(`model file exceeds ${MAX_MODEL_BYTES} byte limit`);
  }
  const data = await readFile(resolved);
  const meta = {
    name: path.basename(resolved),
    bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  modelCache.set(resolved, meta);
  return meta;
}

export function auditExperimentConfig(cfg = {}) {
  const risks = [];
  if (cfg.normalizedBeforeSplit) risks.push('Data leakage: fit scalers ONLY on training split after train/test split.');
  if (cfg.seed === undefined || cfg.seed === null) risks.push('Missing deterministic random seed for reproducibility.');
  if (cfg.fitOnFullData || cfg.trainedOnTestSet) {
    risks.push('Data leakage: model/preprocessing fit on the full dataset (including test rows).');
  }
  if (cfg.testSetUsedForTuning || cfg.tunedOnTestSet) {
    risks.push('Data leakage: hyperparameters tuned on the test set; use a separate validation split.');
  }
  const features = [].concat(cfg.featureNames || cfg.features || []).map((f) => String(f).toLowerCase());
  if (cfg.target && features.includes(String(cfg.target).toLowerCase())) {
    risks.push(`Target leakage: target column "${cfg.target}" is also listed as a feature.`);
  }
  if (Number(cfg.trainTestOverlap) > 0 || Number(cfg.duplicateRowsAcrossSplits) > 0) {
    risks.push(`Train/test leakage: ${cfg.trainTestOverlap || cfg.duplicateRowsAcrossSplits} row(s) appear in both splits.`);
  }
  if (cfg.timeSeries && cfg.shuffledSplit) {
    risks.push('Temporal leakage: shuffled split on time-series data trains on the future; split by time.');
  }
  if (Number(cfg.classImbalanceRatio) > 10 && !cfg.stratified && !cfg.classWeight) {
    risks.push(`Class imbalance ${cfg.classImbalanceRatio}:1 without stratification or class weighting; accuracy will mislead.`);
  }
  return { valid: risks.length === 0, risks };
}

/** Row-id overlap between splits — the concrete form of train/test leakage. */
export function detectSplitLeakage(trainIds = [], testIds = []) {
  const train = new Set(trainIds || []);
  const overlap = [...new Set(testIds || [])].filter((id) => train.has(id));
  return {
    trainCount: train.size,
    testCount: new Set(testIds || []).size,
    overlapCount: overlap.length,
    overlapSample: overlap.slice(0, 10),
    leakage: overlap.length > 0,
  };
}

const quantile = (sorted, q) => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
};
const round4 = (n) => (n === null || n === undefined ? null : Number(n.toFixed(4)));

export function computeFeatureSummary(values = []) {
  const input = Array.isArray(values) ? values : [];
  const nums = input.filter(Number.isFinite);
  const nonFiniteCount = input.length - nums.length;
  if (nums.length === 0) {
    return {
      count: 0, mean: 0, stddev: 0, nonFiniteCount,
      median: null, q1: null, q3: null, iqr: null, skewness: null,
      min: null, max: null, outlierCount: 0, outliers: [],
    };
  }
  const sorted = [...nums].sort((a, b) => a - b);
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
  const stddev = Math.sqrt(variance);
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const outliers = iqr > 0
    ? sorted.filter((v) => v < q1 - 1.5 * iqr || v > q3 + 1.5 * iqr)
    : [];
  const skewness = stddev > 0
    ? nums.reduce((a, b) => a + ((b - mean) / stddev) ** 3, 0) / nums.length
    : 0;
  return {
    count: nums.length,
    mean: round4(mean),
    stddev: round4(stddev),
    min: sorted[0],
    max: sorted[sorted.length - 1],
    median: round4(median),
    q1: round4(q1),
    q3: round4(q3),
    iqr: round4(iqr),
    skewness: round4(skewness),
    nonFiniteCount,
    outlierCount: outliers.length,
    outliers: outliers.slice(0, 20),
  };
}

/**
 * Distribution drift between a reference and a current sample:
 * Population Stability Index over reference-decile bins, mean shift in
 * pooled-stddev units, and the two-sample Kolmogorov-Smirnov statistic.
 * Verdict follows the conventional PSI bands (<0.1 stable, <0.25 moderate).
 */
export function compareDistributions(reference = [], current = []) {
  const ref = (reference || []).filter(Number.isFinite).sort((a, b) => a - b);
  const cur = (current || []).filter(Number.isFinite).sort((a, b) => a - b);
  if (ref.length < 10 || cur.length < 10) {
    return {
      verdict: 'insufficient-data',
      referenceCount: ref.length,
      currentCount: cur.length,
      note: 'Need at least 10 finite values on each side to judge drift; no verdict invented.',
    };
  }
  const edges = [];
  for (let i = 1; i < 10; i += 1) {
    const e = quantile(ref, i / 10);
    if (!edges.length || e > edges[edges.length - 1]) edges.push(e);
  }
  const binOf = (v) => {
    let b = 0;
    while (b < edges.length && v > edges[b]) b += 1;
    return b;
  };
  const refBins = new Array(edges.length + 1).fill(0);
  const curBins = new Array(edges.length + 1).fill(0);
  for (const v of ref) refBins[binOf(v)] += 1;
  for (const v of cur) curBins[binOf(v)] += 1;
  let psi = 0;
  for (let i = 0; i < refBins.length; i += 1) {
    const e = Math.max(refBins[i] / ref.length, 0.0001);
    const a = Math.max(curBins[i] / cur.length, 0.0001);
    psi += (a - e) * Math.log(a / e);
  }
  const refSummary = computeFeatureSummary(ref);
  const curSummary = computeFeatureSummary(cur);
  const pooled = Math.sqrt((refSummary.stddev ** 2 + curSummary.stddev ** 2) / 2);
  const meanShiftStd = pooled > 0 ? (curSummary.mean - refSummary.mean) / pooled : 0;
  let ks = 0;
  let i = 0;
  let j = 0;
  while (i < ref.length || j < cur.length) {
    const v = Math.min(ref[i] ?? Infinity, cur[j] ?? Infinity);
    while (i < ref.length && ref[i] <= v) i += 1;
    while (j < cur.length && cur[j] <= v) j += 1;
    ks = Math.max(ks, Math.abs(i / ref.length - j / cur.length));
  }
  const verdict = psi < 0.1 ? 'stable' : psi < 0.25 ? 'moderate-drift' : 'significant-drift';
  return {
    verdict,
    psi: round4(psi),
    ksStatistic: round4(ks),
    meanShiftStd: round4(meanShiftStd),
    reference: refSummary,
    current: curSummary,
  };
}

export async function runAgent(input = {}) {
  const model = input.modelPath ? await loadModel(input.modelPath) : null;
  const result = {
    status: 'completed',
    configAudit: auditExperimentConfig(input.config || {}),
    summary: computeFeatureSummary(input.values || []),
    drift: Array.isArray(input.referenceValues)
      ? compareDistributions(input.referenceValues, input.values || [])
      : null,
    splitLeakage: (input.trainIds || input.testIds)
      ? detectSplitLeakage(input.trainIds || [], input.testIds || [])
      : null,
    model,
  };
  if (input.fix) {
    const fix = autofixExperimentConfig(input.config || {});
    const ruleFindings = (risks) => risks.map((message) => ({
      rule: /seed/i.test(message) ? 'missing-seed'
        : /Target leakage/i.test(message) ? 'target-leakage'
        : /Temporal leakage/i.test(message) ? 'temporal-leakage'
        : /Class imbalance/i.test(message) ? 'class-imbalance' : 'data-leakage',
    }));
    result.fix = { ...fix, verification: verifyFix(
      ruleFindings(result.configAudit.risks),
      ruleFindings(auditExperimentConfig(fix.fixedConfig).risks), fix.applied) };
  }
  return result;
}
