import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const AGENTS_ROOT = path.dirname(fileURLToPath(import.meta.url));
import { validateManifest } from './_shared/validate-manifest.mjs';

/**
 * Stray folders with no manifest.json: not registered agents, never
 * discovered/executed/tested. Snapshot pushes cannot delete them, so
 * they are quarantined in code and enforced by scripts/run-agent-tests.mjs
 * (any NEW stray folder fails CI). Owner deletion still recommended.
 */
export const QUARANTINED_FOLDERS = [
  'ai_ml', 'ai_ml_engineer', 'aiml-engineer', 'backend',
  'cpp', 'database_engineer', 'exampleAgent', 'frontend',
];
export const EXPECTED_REGISTERED_AGENTS = 25;

/**
 * Resolve `rel` inside `dir`, throwing on traversal or any symlink
 * component (VY-008). Mirrors safeResolveWithin in the API: the agent
 * dir itself is realpath'd once, then every component below it is
 * lstat'd, so file/dir/dangling/nested symlinks are rejected before a
 * manifest read, dynamic import or test execution follows them.
 */
export function confineToAgentDir(dir, rel, label = 'entrypoint') {
  const rawRel = String(rel ?? '');
  if (!rawRel || rawRel.startsWith('/') || rawRel.includes('\\')) {
    throw new Error(`Agent ${label} escapes its directory: ${rel}`);
  }
  const relPath = rawRel
    .split('/')
    .filter((s) => s !== '' && s !== '.')
    .join('/');
  if (!relPath || relPath.split('/').some((s) => s === '..')) {
    throw new Error(`Agent ${label} escapes its directory: ${rel}`);
  }
  let root;
  try {
    root = fs.realpathSync(dir);
  } catch {
    let rootStat;
    try { rootStat = fs.lstatSync(dir); } catch { rootStat = undefined; }
    if (rootStat?.isSymbolicLink()) {
      throw new Error(`Agent ${label} escapes its directory: ${rel}`);
    }
    root = path.resolve(dir);
  }
  const full = path.resolve(root, relPath);
  if (!full.startsWith(root + path.sep)) {
    throw new Error(`Agent ${label} escapes its directory: ${rel}`);
  }
  let current = root;
  for (const segment of relPath.split('/')) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT') return full;
      if (err.code === 'ENOTDIR') {
        throw new Error(`Agent ${label} escapes its directory: ${rel}`);
      }
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Agent ${label} escapes its directory: ${rel} (symlink)`);
    }
  }
  return full;
}

/**
 * Discovers all modular agents registered inside the VYNTHERYX/agents directory.
 */
export function discoverAgentsWithErrors(agentsDir = AGENTS_ROOT) {
  const errors = [];
  if (!fs.existsSync(agentsDir)) return { agents: [], errors };
  const discovered = [];
  for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (entry.name.startsWith('_') || entry.name.startsWith('.')) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      errors.push(`agents/${entry.name}: symlinked agent directory rejected`);
      continue;
    }
    if (!entry.isDirectory()) continue;
    const dir = path.join(agentsDir, entry.name);
    let manifestPath;
    try {
      manifestPath = confineToAgentDir(dir, 'manifest.json', 'manifest');
    } catch (err) {
      errors.push(`agents/${entry.name}: invalid manifest: ${err.message}`);
      continue;
    }
    if (!fs.existsSync(manifestPath)) {
      if (!QUARANTINED_FOLDERS.includes(entry.name)) {
        errors.push(`agents/${entry.name}: no manifest.json and not in quarantine list`);
      }
      continue;
    }
    try {
      const manifest = validateManifest(
        JSON.parse(fs.readFileSync(manifestPath, 'utf8')),
      );
      if (manifest.slug !== entry.name) {
        throw new Error(`manifest slug '${manifest.slug}' != folder '${entry.name}'`);
      }
      confineToAgentDir(dir, manifest.entrypoint);
      discovered.push({
        ...manifest,
        directory: dir,
        relativeDirectory: `agents/${entry.name}`,
      });
    } catch (err) {
      // Never swallow: malformed manifests are logged and reported.
      const msg = `agents/${entry.name}: invalid manifest: ${err.message}`;
      console.error(`[registry] ${msg}`);
      errors.push(msg);
    }
  }
  discovered.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  return { agents: discovered, errors };
}

export function discoverAgents(agentsDir = AGENTS_ROOT, { strict = false } = {}) {
  const { agents, errors } = discoverAgentsWithErrors(agentsDir);
  if (strict && errors.length > 0) {
    throw new Error(`Agent registry errors:\n${errors.join('\n')}`);
  }
  return agents;
}

/**
 * Dynamically imports and executes an agent module by slug or agent name.
 */
export async function executeRegisteredAgent(slugOrName, input = {}, agentsDir = AGENTS_ROOT) {
  const agents = discoverAgents(agentsDir);
  const needle = String(slugOrName ?? '').toLowerCase();
  const target = agents.find(
    (a) =>
      a.slug === slugOrName ||
      String(a.name ?? '').toLowerCase() === needle ||
      String(a.role ?? '').toLowerCase() === needle,
  );
  if (!target) {
    throw new Error(`Registered VYNTHERYX agent not found: ${slugOrName}`);
  }
  const entryPath = confineToAgentDir(target.directory, target.entrypoint || 'src/agent.mjs');
  const mod = await import(pathToFileURL(entryPath).href);
  if (typeof mod.runAgent !== 'function') {
    throw new Error(`Agent "${target.slug}" does not export runAgent()`);
  }
  const startedAt = Date.now();
  const output = await mod.runAgent(input);
  return {
    agent: target.slug,
    role: target.role,
    latencyMs: Date.now() - startedAt,
    output,
  };
}

/**
 * Runs `node --check` and `node --test` across every discovered agent inside the monorepo.
 */
export async function verifyAllRegisteredAgents(agentsDir = AGENTS_ROOT) {
  const agents = discoverAgents(agentsDir);
  const results = [];
  for (const agent of agents) {
    const entryPath = confineToAgentDir(agent.directory, agent.entrypoint || 'src/agent.mjs');
    const testPath = confineToAgentDir(agent.directory, agent.testFile || 'test/agent.test.mjs', 'testFile');
    let ok = true;
    let output = '';
    try {
      await execFileAsync(process.execPath, ['--check', entryPath], {
        cwd: agent.directory,
        timeout: 15000,
      });
      const testRes = await execFileAsync(process.execPath, ['--test', testPath], {
        cwd: agent.directory,
        timeout: 30000,
      });
      output = `${testRes.stdout}\n${testRes.stderr}`.trim();
    } catch (err) {
      ok = false;
      const e = err || {};
      output = `${e.stdout || ''}\n${e.stderr || e.message || ''}`.trim();
    }
    results.push({ slug: agent.slug, name: agent.name, ok, output });
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const cmd = process.argv[2] || 'list';
  if (cmd === 'list') {
    const list = discoverAgents();
    console.log(JSON.stringify({ count: list.length, agents: list.map((a) => ({ slug: a.slug, name: a.name, role: a.role, legacyRepo: a.legacyRepo || null })) }, null, 2));
  } else if (cmd === 'test') {
    const results = await verifyAllRegisteredAgents();
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.length, results: results.map((r) => ({ slug: r.slug, ok: r.ok })) }, null, 2));
    if (failed.length > 0) process.exitCode = 1;
  } else if (cmd === 'run') {
    const slug = process.argv[3];
    const input = process.argv[4] ? JSON.parse(process.argv[4]) : {};
    const res = await executeRegisteredAgent(slug, input);
    console.log(JSON.stringify(res, null, 2));
  }
}
