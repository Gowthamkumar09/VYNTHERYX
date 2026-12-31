import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { ModularAgentManifestDTO } from '@vyntheryx/shared';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import { buildChildEnv } from '../security/child-env.js';

const execFileAsync = promisify(execFile);

/**
 * Discovers, synchronizes, executes, and verifies the 25+ modular VYNTHERYX agents
 * stored under `VYNTHERYX/agents/<slug>/`.
 */
export class AgentRegistryService {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly config: AppConfig,
  ) {}

  agentsRoot(): string {
    return path.join(this.config.rootDir, 'agents');
  }

  discoverModularAgents(): ModularAgentManifestDTO[] {
    const root = this.agentsRoot();
    if (!fs.existsSync(root)) return [];
    const list: ModularAgentManifestDTO[] = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (
        !entry.isDirectory() ||
        entry.name.startsWith('_') ||
        entry.name.startsWith('.')
      ) {
        continue;
      }
      const manifestPath = path.join(root, entry.name, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const raw = JSON.parse(
          fs.readFileSync(manifestPath, 'utf8'),
        ) as Record<string, unknown>;
        list.push({
          slug: String(raw.slug || entry.name),
          name: String(raw.name || entry.name),
          role: String(raw.role || raw.name || entry.name),
          version: String(raw.version || '1.0.0'),
          description: String(raw.description || ''),
          legacyStandaloneRepo: raw.legacyStandaloneRepo
            ? String(raw.legacyStandaloneRepo)
            : null,
          relativeDirectory: `agents/${entry.name}`,
          capabilities: Array.isArray(raw.capabilities)
            ? raw.capabilities.map(String)
            : [],
          technologies: Array.isArray(raw.technologies)
            ? raw.technologies.map(String)
            : [],
          monorepo: String(raw.monorepo || 'Gowthamkumar09/VYNTHERYX'),
        });
      } catch {
        // Skip invalid manifest JSON
      }
    }
    return list.sort((a, b) => a.slug.localeCompare(b.slug));
  }

  syncWorkspaceFromDisk(workspaceId: string): number {
    const manifests = this.discoverModularAgents();
    if (manifests.length === 0) return 0;
    const existing = new Set(
      this.store.listAgents(workspaceId).map((a) => a.name),
    );
    let added = 0;
    for (const m of manifests) {
      if (!existing.has(m.name)) {
        this.store.createAgent(
          {
            workspaceId,
            name: m.name,
            role: m.role,
            description: m.description,
            systemPrompt: `You are VYNTHERYX ${m.name} (${m.role}). ${m.description}`,
            inputSchemaJson: { type: 'object' },
            outputSchemaJson: { type: 'object' },
            enabledTools: ['memory_search', 'json_transform'],
            temperature: 0.25,
          },
          true,
        );
        added++;
      }
    }
    return added;
  }

  async executeModularAgent(
    slug: string,
    input: Record<string, unknown> = {},
  ): Promise<{
    slug: string;
    latencyMs: number;
    result: unknown;
  }> {
    const safeSlug = slug.replace(/[^a-z0-9\-_]/gi, '');
    const dir = path.join(this.agentsRoot(), safeSlug);
    const entryPath = path.join(dir, 'src', 'agent.mjs');
    if (!fs.existsSync(entryPath)) {
      throw new Error(`Modular agent entrypoint not found: agents/${safeSlug}`);
    }
    const mod = (await import(pathToFileURL(entryPath).href)) as {
      runAgent?: (inp: Record<string, unknown>) => Promise<unknown>;
    };
    if (typeof mod.runAgent !== 'function') {
      throw new Error(`Modular agent "${safeSlug}" does not export runAgent()`);
    }
    const startedAt = Date.now();
    const result = await mod.runAgent(input);
    return {
      slug: safeSlug,
      latencyMs: Date.now() - startedAt,
      result,
    };
  }

  async verifyAllModularAgents(): Promise<{
    total: number;
    passed: number;
    failed: number;
    results: Array<{ slug: string; name: string; ok: boolean; output: string }>;
  }> {
    const manifests = this.discoverModularAgents();
    type VerifyResult = { slug: string; name: string; ok: boolean; output: string };
    // Bounded concurrency: sequential verification of 25 agents (a syntax
    // check + a test process each) exceeded the web client's timeout on
    // free hosting, so the result never reached the dashboard. But five at
    // a time overshot the other way: on the free tier's throttled CPU the
    // heaviest test (javascript-engineer, which loads the TypeScript
    // compiler) blew its per-agent timeout and reported 24/25 while
    // passing locally. Two at a time with a generous per-agent budget
    // stays well inside the client's 180s without starving any single
    // test process. Results keep manifest order regardless of completion.
    const results: VerifyResult[] = new Array(manifests.length);
    let nextIndex = 0;
    const verifyOne = async (m: (typeof manifests)[number]): Promise<VerifyResult> => {
      const dir = path.join(this.config.rootDir, m.relativeDirectory);
      let ok = true;
      let output = '';
      try {
        await execFileAsync(process.execPath, ['--check', 'src/agent.mjs'], {
          cwd: dir,
          timeout: 30000,
        });
        const cleanEnv = buildChildEnv();
        const res = await execFileAsync(
          process.execPath,
          ['--test', 'test/agent.test.mjs'],
          { cwd: dir, env: cleanEnv, timeout: 90000 },
        );
        output = `${res.stdout}\n${res.stderr}`.trim();
      } catch (err) {
        ok = false;
        const e = err as { stdout?: string; stderr?: string; message?: string };
        output = `${e.stdout || ''}\n${e.stderr || e.message || ''}`.trim();
      }
      return { slug: m.slug, name: m.name, ok, output };
    };
    const workers = Array.from(
      { length: Math.min(2, manifests.length) },
      async () => {
        while (nextIndex < manifests.length) {
          const index = nextIndex;
          nextIndex += 1;
          results[index] = await verifyOne(manifests[index]);
        }
      },
    );
    await Promise.all(workers);

    const failed = results.filter((r) => !r.ok).length;
    return {
      total: results.length,
      passed: results.length - failed,
      failed,
      results,
    };
  }
}
