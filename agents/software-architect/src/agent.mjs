import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function detectCycles(edges) {
  const visited = new Set();
  const stack = new Set();
  const cycles = [];
  const dfs = (node, trail) => {
    if (stack.has(node)) { cycles.push([...trail, node]); return; }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    for (const next of edges.get(node) || []) dfs(next, [...trail, node]);
    stack.delete(node);
  };
  for (const key of edges.keys()) dfs(key, []);
  return cycles;
}

export async function runAgent(input = {}) {
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const files = walkSourceFiles(targetDir, /\.(m?js|ts)$/);
  const edges = new Map();
  for (const f of files) {
    const rel = path.relative(targetDir, f).replace(/\\/g, '/');
    const txt = fs.readFileSync(f, 'utf8');
    const deps = [];
    for (const m of txt.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      deps.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
    }
    edges.set(rel, deps);
  }
  const cycles = detectCycles(edges);
  return { status: 'completed', filesAnalyzed: files.length, cyclesFound: cycles.length, cycles };
}
