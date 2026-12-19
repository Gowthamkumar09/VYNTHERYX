export function auditExperimentConfig(cfg = {}) {
  const risks = [];
  if (cfg.normalizedBeforeSplit) risks.push('Data leakage: fit scalers ONLY on training split after train/test split.');
  if (cfg.seed === undefined || cfg.seed === null) risks.push('Missing deterministic random seed for reproducibility.');
  return { valid: risks.length === 0, risks };
}

export function computeFeatureSummary(values = []) {
  const nums = values.filter(Number.isFinite);
  if (nums.length === 0) return { count: 0, mean: 0, stddev: 0 };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
  return { count: nums.length, mean: Number(mean.toFixed(4)), stddev: Number(Math.sqrt(variance).toFixed(4)), min: Math.min(...nums), max: Math.max(...nums) };
}

export async function runAgent(input = {}) {
  return {
    status: 'completed',
    configAudit: auditExperimentConfig(input.config || { normalizedBeforeSplit: false, seed: 42 }),
    summary: computeFeatureSummary(input.values || [0.2, 0.4, 0.6, 0.8]),
  };
}
