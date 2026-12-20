import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import manifestSchema from './manifestSchema.json' assert { type: 'json' };

/**
 * Bounded LRU cache with TTL. Mirrors the cache implementation used for models.
 */
function createBoundedCache({ maxEntries = 32, ttlMs = 300_000 } = {}) {
  const entries = new Map();
  return {
    get(key, now = Date.now()) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (now - hit.storedAt > ttlMs) {
        entries.delete(key);
        return undefined;
      }
      // Refresh LRU order
      entries.delete(key);
      entries.set(key, hit);
      return hit.value;
    },
    set(key, value, now = Date.now()) {
      entries.delete(key);
      entries.set(key, { value, storedAt: now });
      while (entries.size > maxEntries) {
        // Evict the oldest entry (first inserted)
        entries.delete(entries.keys().next().value);
      }
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

// Cache for manifest files keyed by their absolute path
const manifestCache = createBoundedCache({ maxEntries: 32, ttlMs: 300_000 });

// Prepare AJV validator (compiled once)
const ajv = new Ajv({ allErrors: true, strict: false });
const validateManifest = ajv.compile(manifestSchema);

/**
 * Load and parse a JSON manifest file, caching the result.
 * Subsequent calls with the same absolute path return the cached object.
 *
 * @param {string} manifestPath - Path to the manifest JSON file.
 * @param {object} [options]
 * @param {string} [options.allowedDir] - Optional directory restriction; if provided, the manifest must reside within this directory.
 * @returns {Promise<any>} Parsed and validated manifest object.
 */
export async function loadManifest(manifestPath, { allowedDir } = {}) {
  if (!manifestPath || typeof manifestPath !== 'string') {
    throw new Error('manifestPath must be a non‑empty string');
  }

  // Resolve to an absolute path
  const resolved = path.resolve(manifestPath);

  if (allowedDir) {
    const root = path.resolve(allowedDir);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error('manifestPath must stay inside the allowed directory');
    }
  }

  const cached = manifestCache.get(resolved);
  if (cached) return cached;

  const data = await readFile(resolved, { encoding: 'utf8' });
  let parsed;
  try {
    parsed = JSON.parse(data);
  } catch (e) {
    throw new Error(`Failed to parse JSON manifest at ${resolved}: ${e.message}`);
  }

  // Validate against the strict schema
  if (!validateManifest(parsed)) {
    const errors = (validateManifest.errors || [])
      .map(err => `${err.instancePath || '/'} ${err.message}`)
      .join('; ');
    throw new Error(`Manifest validation failed at ${resolved}: ${errors}`);
  }

  manifestCache.set(resolved, parsed);
  return parsed;
}

/**
 * Clear the internal manifest cache. Primarily intended for test suites to ensure a clean state.
 */
export function clearManifestCache() {
  manifestCache.clear();
}
