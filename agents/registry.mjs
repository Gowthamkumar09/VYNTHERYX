import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const AGENTS_ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * Discovers all modular agents registered inside the VYNTHERYX/agents directory.
 */
export function discoverAgents(agentsDir = AGENTS_ROOT) {
  if (!fs.existsSync(agentsDir)) return [];
  const discovered = [];
  for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) {
      continue;
    }
    const dir = path.join(agentsDir, entry.name);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      discovered.push({
        ...manifest,
        slug: manifest.slug || entry.name,
        directory: dir,
        relativeDirectory: `agents/${entry.name}`,
      });
    } catch {
      // Ignore malformed manifest files safely
    }
  }
  return discovered.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
}

/**
 * Dynamically imports and executes an agent module by slug or agent name.
 */
export async function executeRegisteredAgent(slugOrName, input = {}, agentsDir = AGENTS_ROOT) {
  const agents = discoverAgents(agentsDir);
  const target = agents.find(
    (a) =>
      a.slug === slugOrName ||
      a.name.toLowerCase() === String(slugOrName).toLowerCase() ||
      a.role.toLowerCase() === String(slugOrName).toLowerCase(),
  );
  if (!target) {
    throw new Error(`Registered VYNTHERYX agent not found: ${slugOrName}`);
  }
  const entryPath = path.join(target.directory, target.entrypoint || 'src/agent.mjs');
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
    const entryPath = path.join(agent.directory, agent.entrypoint || 'src/agent.mjs');
    const testPath = path.join(agent.directory, agent.testFile || 'test/agent.test.mjs');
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
