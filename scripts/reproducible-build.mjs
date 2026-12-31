#!/usr/bin/env node
/**
 * Reproducible build manifest (Phase 14), zero-dependency.
 *
 *   node scripts/reproducible-build.mjs manifest [--out <file>] [path...]
 *   node scripts/reproducible-build.mjs verify <manifest.json> [root]
 *
 * The manifest is deterministic: paths sorted, per-file sha256 + byte
 * count, a manifestHash over the canonical "sha256  bytes  path" lines,
 * and NO timestamps/hostnames — the same tree always produces the same
 * manifest bytes, so two builds/machines can be diffed exactly.
 * verify recomputes from disk and exits 1 on missing/extra/changed
 * files or a manifestHash that does not match its own file list.
 * Default inputs are the build inputs of this repo (sources + lockfile).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.tmp', '__pycache__', 'data']);
export const DEFAULT_INPUTS = [
  'package.json',
  'package-lock.json',
  'tsconfig.base.json',
  'apps/api/package.json',
  'apps/api/tsconfig.json',
  'apps/api/src',
  'apps/web/package.json',
  'apps/web/src',
  'packages/shared/package.json',
  'packages/shared/src',
  'scripts',
];

function collect(root, rel, out) {
  const abs = path.join(root, rel);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return; // missing input is reported by verify / empty manifest entry
  }
  if (stat.isFile()) {
    out.push(rel.split(path.sep).join('/'));
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith('.') && entry.isDirectory()) continue;
    collect(root, path.join(rel, entry.name), out);
  }
}

export function buildManifest(root = process.cwd(), inputs = DEFAULT_INPUTS) {
  const relFiles = [];
  for (const input of inputs) collect(root, input, relFiles);
  const files = [...new Set(relFiles)].sort().map((rel) => {
    const bytes = fs.readFileSync(path.join(root, rel));
    return {
      path: rel,
      bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  });
  const canonical = files.map((f) => `${f.sha256}  ${f.bytes}  ${f.path}`).join('\n');
  return {
    version: 1,
    algorithm: 'sha256',
    inputs: [...inputs].sort(),
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    files,
    manifestHash: crypto.createHash('sha256').update(canonical).digest('hex'),
  };
}

export function verifyManifest(manifest, root = process.cwd()) {
  const problems = [];
  const canonical = (manifest.files ?? [])
    .map((f) => `${f.sha256}  ${f.bytes}  ${f.path}`)
    .join('\n');
  const selfHash = crypto.createHash('sha256').update(canonical).digest('hex');
  if (selfHash !== manifest.manifestHash) {
    problems.push('manifestHash does not match the manifest file list (tampered or corrupted manifest)');
  }
  const current = buildManifest(root, manifest.inputs ?? DEFAULT_INPUTS);
  const expected = new Map((manifest.files ?? []).map((f) => [f.path, f]));
  const actual = new Map(current.files.map((f) => [f.path, f]));
  for (const [p, f] of expected) {
    const now = actual.get(p);
    if (!now) problems.push(`missing: ${p}`);
    else if (now.sha256 !== f.sha256 || now.bytes !== f.bytes) problems.push(`changed: ${p}`);
  }
  for (const p of actual.keys()) {
    if (!expected.has(p)) problems.push(`extra: ${p}`);
  }
  return {
    ok: problems.length === 0,
    manifestHash: manifest.manifestHash,
    currentHash: current.manifestHash,
    fileCount: current.fileCount,
    problems,
  };
}

function main(argv) {
  const [mode, ...rest] = argv;
  if (mode === 'manifest') {
    let out = null;
    const inputs = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--out') out = rest[++i];
      else inputs.push(rest[i]);
    }
    const manifest = buildManifest(process.cwd(), inputs.length ? inputs : DEFAULT_INPUTS);
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    if (out) {
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(out, text);
      console.log(JSON.stringify({ ok: true, out, fileCount: manifest.fileCount, totalBytes: manifest.totalBytes, manifestHash: manifest.manifestHash }, null, 2));
    } else {
      process.stdout.write(text);
    }
    return 0;
  }
  if (mode === 'verify') {
    const [manifestPath, root] = rest;
    if (!manifestPath) {
      console.error('usage: reproducible-build.mjs verify <manifest.json> [root]');
      return 2;
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      console.log(JSON.stringify({ ok: false, problems: [`cannot read manifest: ${err.message}`] }, null, 2));
      return 1;
    }
    const result = verifyManifest(manifest, root ? path.resolve(root) : process.cwd());
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  console.error('usage: reproducible-build.mjs manifest [--out <file>] [path...] | verify <manifest.json> [root]');
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
