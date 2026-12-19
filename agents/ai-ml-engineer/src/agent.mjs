import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DEFAULT_MODEL_DIR =
  process.env.VYNTHERYX_MODEL_DIR || process.env.VYNTRIX_MODEL_DIR || path.join(AGENT_DIR, 'models');
export const MAX_MODEL_BYTES = 5 * 1024 * 1024;

import { loadManifest } from '../../_shared/validate-manifest.mjs';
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
  const model = input.modelPath ? await loadModel(input.modelPath) : null;
  return {
    status: 'completed',
    configAudit: auditExperimentConfig(input.config || { normalizedBeforeSplit: false, seed: 42 }),
    summary: computeFeatureSummary(input.values || [0.2, 0.4, 0.6, 0.8]),
    model,
  };
}
