import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { architectRemediation } from '../../_shared/remediation.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

/**
 * Returns each import cycle as an explicit path (first node repeated at the
 * end, e.g. ['a.js', 'b.js', 'a.js']). The same cycle reached from different
 * entry points is reported once, canonicalized by its smallest rotation.
 */
export function detectCycles(edges) {
  const visited = new Set();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  const seen = new Set();
  const canonical = (cycle) => {
    const body = cycle.slice(0, -1);
    let best = null;
    for (let i = 0; i < body.length; i += 1) {
      const rot = [...body.slice(i), ...body.slice(0, i)].join('>');
      if (best === null || rot < best) best = rot;
    }
    return best;
  };
  const dfs = (node) => {
    if (onStack.has(node)) {
      const cycle = [...stack.slice(stack.indexOf(node)), node];
      const key = canonical(cycle);
      if (!seen.has(key)) { seen.add(key); cycles.push(cycle); }
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    stack.push(node);
    onStack.add(node);
    for (const next of edges.get(node) || []) dfs(next);
    stack.pop();
    onStack.delete(node);
  };
  for (const key of edges.keys()) dfs(key);
  return cycles;
}

/**
 * Fan-in / fan-out and god-file analysis over a module graph.
 * `files` is an array of { file, loc, imports: [resolvedFile, ...] }.
 * A god file is one that is both large and highly connected, or extreme on
 * either axis alone; thresholds are explicit so callers can tune them.
 */
export function analyzeArchitecture(files, { godLoc = 500, godFanOut = 15, hubFanIn = 10 } = {}) {
  const fanOut = new Map();
  const fanIn = new Map();
  for (const f of files) {
    const deps = [...new Set(f.imports || [])].filter((d) => d !== f.file);
    fanOut.set(f.file, deps.length);
    if (!fanIn.has(f.file)) fanIn.set(f.file, 0);
    for (const d of deps) fanIn.set(d, (fanIn.get(d) || 0) + 1);
  }
  const modules = files.map((f) => ({
    file: f.file,
    loc: f.loc || 0,
    fanOut: fanOut.get(f.file) || 0,
    fanIn: fanIn.get(f.file) || 0,
  })).sort((a, b) => (b.fanIn + b.fanOut) - (a.fanIn + a.fanOut));
  const godFiles = modules
    .filter((m) => m.loc >= godLoc * 2 || m.fanOut >= godFanOut * 2
      || (m.loc >= godLoc && m.fanOut >= Math.ceil(godFanOut / 2))
      || (m.fanOut >= godFanOut && m.loc >= Math.ceil(godLoc / 2)))
    .map((m) => ({
      ...m,
      reasons: [
        ...(m.loc >= godLoc ? [`${m.loc} lines (>= ${godLoc})`] : []),
        ...(m.fanOut >= godFanOut ? [`imports ${m.fanOut} modules (>= ${godFanOut})`] : []),
      ],
    }));
  const hubs = modules.filter((m) => m.fanIn >= hubFanIn);
  const edges = new Map(files.map((f) => [f.file, [...new Set(f.imports || [])]]));
  return { modules, godFiles, hubs, cyclePaths: detectCycles(edges) };
}

export async function runAgent(input = {}) {
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const files = walkSourceFiles(targetDir, /\.(m?js|ts)$/);
  const relOf = (f) => path.relative(targetDir, f).replace(/\\/g, '/');
  const known = new Set(files.map(relOf));
  const resolveDep = (fromRel, spec) => {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
    for (const cand of [base, `${base}.js`, `${base}.mjs`, `${base}.ts`, `${base}.tsx`,
      `${base}/index.js`, `${base}/index.mjs`, `${base}/index.ts`]) {
      if (known.has(cand)) return cand;
    }
    return base; // unresolved relative import: kept so fan-out stays honest
  };
  const fileStats = [];
  const edges = new Map();
  for (const f of files) {
    const rel = relOf(f);
    const txt = fs.readFileSync(f, 'utf8');
    const deps = [];
    const specs = [
      ...txt.matchAll(/(?:from\s+|import\s+|require\s*\(\s*)['"](\.[^'"]+)['"]/g),
    ].map((m) => m[1]);
    for (const spec of specs) deps.push(resolveDep(rel, spec));
    edges.set(rel, deps);
    fileStats.push({ file: rel, loc: txt.split(/\r?\n/).length, imports: deps });
  }
  const cycles = detectCycles(edges);
  const architecture = analyzeArchitecture(fileStats);
  const result = {
    status: 'completed',
    filesAnalyzed: files.length,
    cyclesFound: cycles.length,
    cycles,
    godFiles: architecture.godFiles,
    hubs: architecture.hubs,
    modules: architecture.modules,
  };
  if (input.fix) result.fix = architectRemediation({ cycles, godFiles: architecture.godFiles, modules: architecture.modules });
  return result;
}
