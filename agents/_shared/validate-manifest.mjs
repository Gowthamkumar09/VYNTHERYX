import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from './logger.mjs';

const log = createLogger('validation');

const SCHEMA_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'manifest.schema.json');
const MANIFEST_SCHEMA = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

/**
 * Validates an agent manifest object against agents/_shared/manifest.schema.json.
 * Throws a descriptive Error when required properties are missing or malformed.
 */
function validateManifestInner(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid manifest: expected a JSON object');
  }

  // additionalProperties: false — unknown keys are schema violations
  // (issue #48). Legacy keys must be declared in the schema explicitly.
  if (MANIFEST_SCHEMA.additionalProperties === false) {
    for (const key of Object.keys(manifest)) {
      if (!(key in MANIFEST_SCHEMA.properties)) {
        throw new Error(`Invalid manifest: additional property '${key}' is not allowed`);
      }
    }
  }

  for (const prop of MANIFEST_SCHEMA.required) {
    if (!(prop in manifest) || manifest[prop] === undefined || manifest[prop] === null) {
      throw new Error(`Invalid manifest: missing required property '${prop}'`);
    }
  }

  for (const [key, spec] of Object.entries(MANIFEST_SCHEMA.properties)) {
    if (!(key in manifest) || manifest[key] === undefined || manifest[key] === null) continue;
    const val = manifest[key];
    if (spec.type === 'string') {
      if (typeof val !== 'string') {
        throw new Error(`Invalid manifest: property '${key}' must be a string`);
      }
      if (spec.minLength && val.trim().length < spec.minLength) {
        throw new Error(`Invalid manifest: property '${key}' must not be empty`);
      }
      if (spec.pattern && !new RegExp(spec.pattern).test(val)) {
        throw new Error(`Invalid manifest: property '${key}' must match ${spec.pattern}`);
      }
    } else if (spec.type === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(`Invalid manifest: property '${key}' must be a finite number`);
      }
      if (spec.minimum !== undefined && val < spec.minimum) {
        throw new Error(`Invalid manifest: property '${key}' must be >= ${spec.minimum}`);
      }
      if (spec.maximum !== undefined && val > spec.maximum) {
        throw new Error(`Invalid manifest: property '${key}' must be <= ${spec.maximum}`);
      }
    } else if (spec.type === 'array') {
      if (!Array.isArray(val) || (spec.items?.type === 'string' && !val.every((x) => typeof x === 'string'))) {
        throw new Error(`Invalid manifest: property '${key}' must be an array of strings`);
      }
    }
  }

  // Entrypoint/testFile must stay inside the agent directory: no absolute
  // paths, no `..` traversal out of agents/<slug>/.
  for (const key of ['entrypoint', 'testFile', 'cli']) {
    const val = manifest[key];
    if (typeof val !== 'string' || !val) continue;
    const norm = val.replace(/\\/g, '/');
    if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..')) {
      throw new Error(`Invalid manifest: property '${key}' must be a relative path inside the agent directory`);
    }
  }

  return manifest;
}

export function validateManifest(manifest) {
  try {
    const result = validateManifestInner(manifest);
    log.info('manifest.validated', { agent: manifest?.name ?? null });
    return result;
  } catch (err) {
    log.error('manifest.invalid', { error: err.message });
    throw err;
  }
}

/**
 * Loads, parses, and validates an agent's manifest.json from disk.
 */
export function loadManifest(manifestPath) {
  let raw;
  try {
    raw = fs.readFileSync(manifestPath, 'utf8');
  } catch (err) {
    throw new Error(`Invalid manifest: unable to read ${manifestPath}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid manifest: malformed JSON in ${manifestPath}: ${err.message}`);
  }
  return validateManifest(parsed);
}
