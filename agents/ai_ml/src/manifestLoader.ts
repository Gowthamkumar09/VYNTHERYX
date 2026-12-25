import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';

// Cache file is placed alongside the agent directory (agents/ai_ml/.manifestCache.json)
const CACHE_PATH = resolve(__dirname, '..', '.manifestCache.json');

let cachedManifest: any = null;
let loadedFromCache = false;

/**
 * Loads the AI‑ML manifest. On first invocation it simulates a fresh load and writes
 * the result to a JSON file so that subsequent processes can read it back.
 * Subsequent invocations (including from a new process) will read the cache file
 * and log that the manifest was loaded from cache.
 */
export function loadManifest(): any {
  // In‑process memoisation – if we already have it, just return.
  if (cachedManifest) {
    return cachedManifest;
  }

  // Attempt to read persisted cache.
  if (existsSync(CACHE_PATH)) {
    try {
      const raw = readFileSync(CACHE_PATH, 'utf-8');
      cachedManifest = JSON.parse(raw);
      loadedFromCache = true;
      console.log('manifest loaded from cache');
      return cachedManifest;
    } catch (e) {
      // If the cache is corrupted we fall back to a fresh load.
    }
  }

  // Simulate a fresh manifest load (e.g., fetching from a remote service).
  cachedManifest = { loadedAt: Date.now() };
  try {
    writeFileSync(CACHE_PATH, JSON.stringify(cachedManifest), 'utf-8');
  } catch (e) {
    // Non‑critical – if we cannot write the cache we still return the manifest.
  }
  console.log('manifest loaded fresh');
  return cachedManifest;
}
