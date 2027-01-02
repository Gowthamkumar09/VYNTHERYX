#!/usr/bin/env node
/**
 * VY-013: every committed .json file (including *.meta.json) must
 * parse. Two generated-app metadata files shipped as literal escaped
 * text ("{\n  \"name\": ...}") and failed JSON.parse. This runs in
 * `npm test` (hence CI) and standalone via `npm run validate:json`;
 * no workflow file change needed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.next']);

/** Return [{ file, error }] for every unparseable .json under root. */
export function findInvalidJson(root) {
  const invalid = [];
  let checked = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        const file = path.join(dir, entry.name);
        checked += 1;
        try {
          JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch (err) {
          invalid.push({
            file: path.relative(root, file),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  };
  walk(root);
  return { checked, invalid };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { checked, invalid } = findInvalidJson(root);
  for (const { file, error } of invalid) {
    console.log(`FAIL invalid JSON: ${file}: ${error}`);
  }
  console.log(`json validation: ${checked} file(s) checked, ${invalid.length} invalid`);
  process.exit(invalid.length === 0 && checked > 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
