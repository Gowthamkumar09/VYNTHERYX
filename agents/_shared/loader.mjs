// Loads and validates an agent's manifest.json.
// Callers MUST pass their own agent directory or manifest path:
//   loadValidatedManifest(new URL('.', import.meta.url))  // agent dir
//   loadValidatedManifest('/abs/path/to/agents/<slug>')   // agent dir
//   loadValidatedManifest('/abs/path/to/manifest.json')   // file
// The old no-arg version resolved manifest.json inside agents/_shared/
// (where none exists) and always threw ENOENT.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest } from './validate-manifest.mjs';

export function loadValidatedManifest(manifestPathOrDir) {
  if (!manifestPathOrDir) {
    throw new Error(
      'loadValidatedManifest requires the agent directory or manifest.json path ' +
        '(e.g. loadValidatedManifest(new URL(".", import.meta.url)))',
    );
  }
  let p = manifestPathOrDir instanceof URL ? fileURLToPath(manifestPathOrDir) : String(manifestPathOrDir);
  p = path.resolve(p);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'manifest.json');
  return loadManifest(p);
}
