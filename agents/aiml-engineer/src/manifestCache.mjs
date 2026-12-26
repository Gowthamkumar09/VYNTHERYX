import fs from 'fs';
import path from 'path';

let cachedManifest = null;
let cachedRawContent = null;
let watcher = null;

export function getManifest(manifestPath = path.resolve(process.cwd(), 'agents/aiml-engineer/manifest.json')) {
  const resolvedPath = path.resolve(manifestPath);
  if (cachedManifest && cachedRawContent) {
    try {
      const stat = fs.statSync(resolvedPath);
      // If file hasn't changed or we use watcher, return cached
      return cachedManifest;
    } catch (e) {
      // fallback
    }
  }

  try {
    const raw = fs.readFileSync(resolvedPath, 'utf8');
    if (raw === cachedRawContent && cachedManifest) {
      return cachedManifest;
    }
    cachedRawContent = raw;
    cachedManifest = JSON.parse(raw);

    if (!watcher) {
      try {
        watcher = fs.watch(resolvedPath, (eventType) => {
          if (eventType === 'change' || eventType === 'rename') {
            invalidateCache();
          }
        });
      } catch (err) {
        // Watcher might fail in some sandbox environments, ignore safely
      }
    }

    return cachedManifest;
  } catch (error) {
    if (cachedManifest) {
      return cachedManifest;
    }
    throw error;
  }
}

export function invalidateCache() {
  cachedManifest = null;
  cachedRawContent = null;
  if (watcher) {
    try {
      watcher.close();
    } catch (e) {}
    watcher = null;
  }
}
