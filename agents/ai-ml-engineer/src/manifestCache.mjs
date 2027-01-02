import { readFile, unlink, access, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../../_shared/validate-manifest.mjs';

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

// Single shared schema validator (agents/_shared/manifest.schema.json);
// the old duplicate manifestSchema.json in this folder is deprecated.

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
  if (cached) {
    try {
      const st = await stat(resolved);
      if (st.mtimeMs === cached.mtimeMs) return cached.value;
    } catch { /* missing/unreadable: fall through to read, which errors honestly */ }
  }

  // Helper to read, parse and validate a manifest file
  const readAndValidate = async (filePath) => {
    const raw = await readFile(filePath, { encoding: 'utf8' });
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error(`Failed to parse JSON manifest at ${filePath}: ${e.message}`);
    }
    try {
      validateManifest(parsed);
    } catch (e) {
      throw new Error(`Manifest validation failed at ${filePath}: ${e.message}`);
    }
    return parsed;
  };

  try {
    const parsed = await readAndValidate(resolved);
    const st = await stat(resolved).catch(() => null);
    manifestCache.set(resolved, { value: parsed, mtimeMs: st?.mtimeMs ?? null });
    return parsed;
  } catch (originalError) {
    // Only a *.cache.json file may be deleted as corrupted cache.
    // NEVER delete the original manifest.json on a validation error.
    if (/\.cache\.json$/i.test(resolved)) {
      try { await unlink(resolved); } catch (_) { /* ignore */ }
    }

    // Derive a fallback manifest path (e.g., replace .cache.json with .json)
    const fallbackPath = resolved.replace(/\.cache\.json$/i, '.json');
    if (fallbackPath !== resolved) {
      try {
        await access(fallbackPath);
        const fallbackParsed = await readAndValidate(fallbackPath);
        // Cache under the fallback (original) path for future calls.
        const fst = await stat(fallbackPath).catch(() => null);
        manifestCache.set(fallbackPath, { value: fallbackParsed, mtimeMs: fst?.mtimeMs ?? null });
        return fallbackParsed;
      } catch (fallbackError) {
        // If fallback also fails, surface the original parsing error for clarity.
        throw originalError;
      }
    }
    // No fallback available – rethrow the original error.
    throw originalError;
  }
}

/**
 * Clear the internal manifest cache. Primarily intended for test suites to ensure a clean state.
 */
export function clearManifestCache() {
  manifestCache.clear();
}
