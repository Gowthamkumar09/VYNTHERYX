import fs from 'node:fs';
import path from 'node:path';
import { logEvent } from '../observability.js';
import { pathToFileURL } from 'node:url';
import type { CoreAgentGateway } from './core-agents.js';
import {
  formatLlmVerdict, llmReasoningEnabled, llmReasoningMaxCalls,
  runLlmReasoningSweep, selectLlmCohort,
  type EvidenceQuality, type LlmReasoningSlug,
} from './llm-reasoning.js';
import {
  readPersistedRouteLatency, routeLatencySnapshot, routeLatencySources,
} from './route-latency.js';

/**
 * All-25 agent sweep: every registered modular agent runs on every daily
 * run, fed REAL repository data (never the agents' sample defaults).
 * A language agent with no matching source in the repo audits an empty
 * scan and says so in `inputSource` — honest idle, not fake work.
 * Findings are advisory: guardrails + tests still decide what ships.
 */
export const ALL_AGENT_SLUGS = [
  'ai-ml-engineer', 'backend-agent', 'c-engineer', 'cpp-engineer',
  'database-engineer', 'debugging-agent', 'dependency-management-agent',
  'deployment-agent', 'devops-agent', 'documentation-agent',
  'frontend-agent', 'generative-ai-engineer', 'github-agent',
  'idea-intelligence-agent', 'java-engineer', 'javascript-engineer',
  'performance-agent', 'product-strategist', 'python-engineer',
  'quality-monitoring-agent', 'release-management-agent', 'research-agent',
  'security-agent', 'software-architect', 'testing-agent',
] as const;

export interface AllAgentsContext {
  issueTitles?: string[];
  candidateTitle?: string;
  commitMessages?: string[];
  failureTraces?: string[];
  /** Real measured values, e.g. patch-attempt judge scores. */
  metricValues?: number[];
  openIssueCount?: number;
  /** LLM gateway for rotating-cohort reasoning over all 25 (optional). */
  gateway?: CoreAgentGateway | null;
  /** Override cohort selection (tests/operator); default rotates by time. */
  llmSlugs?: LlmReasoningSlug[];
  llmNowMs?: number;
  llmMaxCalls?: number;
  /** Regressed agents from sweep history: LLM cohort priority next sweep. */
  llmPrioritySlugs?: string[];
  /** Scouted external work routed to language agents (C/Java/C++). */
  externalWork?: Array<{ slug: string; title: string; url: string; language: string }>;
}

export interface AgentSweepResult {
  slug: string;
  ok: boolean;
  latencyMs: number;
  inputSource: string;
  summary: string;
  /** Verified-autofix/remediation outcome for this sweep (fix: true). */
  fixApplied?: number;
  fixRefused?: number;
  fixVerified?: boolean | null;
}

const SKIP = new Set(['node_modules', '.git', 'dist', 'data', '__pycache__']);

function readIf(file: string): string {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function findFiles(root: string, ext: RegExp, limit = 4000): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (out.length >= limit || !fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= limit) break;
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (ext.test(e.name)) out.push(full);
    }
  };
  walk(root);
  return out;
}

function firstWith(root: string, ext: RegExp): string | null {
  return findFiles(root, ext, 1)[0] ?? null;
}

/**
 * Real patch-attempt durations recorded by previous runs. Absent file (or
 * rows without a finite durationMs) yields no samples — never invented ones.
 */
function readPatchAttemptDurations(rootDir: string): { present: boolean; samples: number[] } {
  const file = path.join(rootDir, 'reports', 'ml', 'patch-attempts.jsonl');
  if (!fs.existsSync(file)) return { present: false, samples: [] };
  const samples: number[] = [];
  let malformed = 0;
  for (const line of readIf(file).split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as { durationMs?: unknown };
      if (typeof row.durationMs === 'number' && Number.isFinite(row.durationMs) && row.durationMs >= 0) {
        samples.push(row.durationMs);
      }
    } catch { malformed++; /* malformed row: skipped, not counted */ }
  }
  if (malformed > 0) {
    logEvent('warn', 'patch_attempt_rows_malformed', { malformed });
  }
  return { present: true, samples };
}

/** Real inputs per agent, each labelled with where the data came from. */
export function buildAgentInputs(
  rootDir: string,
  ctx: AllAgentsContext = {},
): Record<string, { input: Record<string, unknown>; inputSource: string }> {
  const pkgRaw = readIf(path.join(rootDir, 'package.json'));
  const pkg = pkgRaw ? (JSON.parse(pkgRaw) as Record<string, unknown>) : {};
  // Workspace packages hold the real dependencies; root package.json has
  // none, so scanning only root audited zero dependencies.
  const workspacePkgs: Array<{ name: string; pkg: Record<string, unknown> }> = [
    { name: 'package.json', pkg },
  ];
  for (const base of ['apps', 'packages']) {
    const baseDir = path.join(rootDir, base);
    if (!fs.existsSync(baseDir)) continue;
    for (const entry of fs.readdirSync(baseDir).sort()) {
      const raw = readIf(path.join(baseDir, entry, 'package.json'));
      if (raw) {
        workspacePkgs.push({
          name: `${base}/${entry}/package.json`,
          pkg: JSON.parse(raw) as Record<string, unknown>,
        });
      }
    }
  }
  const readme = readIf(path.join(rootDir, 'README.md'));
  const dockerfile = readIf(path.join(rootDir, 'Dockerfile'));
  const workflowDir = path.join(rootDir, '.github', 'workflows');
  const workflowFiles = fs.existsSync(workflowDir)
    ? fs.readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f)).sort()
    : [];
  // ALL workflows, not just the first: duplicate crons / missing
  // concurrency only show up in the cross-workflow view.
  const workflows = workflowFiles.map((f) => ({
    name: `.github/workflows/${f}`,
    yaml: readIf(path.join(workflowDir, f)),
  }));

  // Real API routes declared in source.
  const routes: Array<{ method: string; path: string }> = [];
  for (const f of findFiles(path.join(rootDir, 'apps', 'api', 'src'), /\.ts$/)) {
    for (const m of readIf(f).matchAll(/\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) {
      routes.push({ method: m[1].toUpperCase(), path: m[2] });
    }
  }
  // Real SQL schema declared in source.
  const sqlParts: string[] = [];
  for (const f of findFiles(path.join(rootDir, 'apps', 'api', 'src'), /\.ts$/)) {
    for (const m of readIf(f).matchAll(/CREATE TABLE[^;]+;/gi)) sqlParts.push(m[0]);
  }
  const appTitles = fs.existsSync(path.join(rootDir, 'applications'))
    ? fs.readdirSync(path.join(rootDir, 'applications'))
    : [];
  const pyFiles = findFiles(path.join(rootDir, 'applications'), /\.py$/, 40)
    .filter((f) => !f.includes('__pycache__')).sort();
  const javaFiles = findFiles(rootDir, /\.java$/, 40)
    .filter((f) => !f.includes(`${path.sep}applications${path.sep}`)).sort();
  const cFiles = findFiles(rootDir, /\.(c|h)$/, 40)
    .filter((f) => !f.includes(`${path.sep}applications${path.sep}`)).sort();
  const cppFiles = findFiles(rootDir, /\.(cpp|hpp|cc)$/, 40).sort();
  const cppFile = cppFiles[0] ?? null;
  // Every modular agent's own source + registry: real JS breadth
  // instead of syntax-checking one file and calling it coverage.
  const jsFiles = [
    path.join(rootDir, 'agents', 'registry.mjs'),
    ...findFiles(path.join(rootDir, 'agents'), /agent\.mjs$/, 60)
      .filter((f) => f.includes(`${path.sep}src${path.sep}`)).sort(),
  ].filter((f) => fs.existsSync(f));
  const docsCorpus = findFiles(path.join(rootDir, 'docs'), /\.md$/, 20)
    .sort().map((f) => `\n\n# ${path.basename(f)}\n${readIf(f)}`).join('')
    .slice(0, 30_000);
  const corePrompts = readIf(path.join(rootDir, 'apps', 'api', 'src', 'engine', 'core-agents.ts'))
    + '\n' + readIf(path.join(rootDir, 'apps', 'api', 'src', 'engine', 'llm-reasoning.ts'));
  const dbFile = firstWith(path.join(rootDir, 'data'), /\.db$/);
  const openIssues = ctx.openIssueCount ?? (ctx.issueTitles?.length ?? 0);
  const patchDurations = readPatchAttemptDurations(rootDir);
  // Real measured API route latencies: in-memory ring when the sweep runs
  // inside the API process, persisted JSONL when it runs as the daily CLI.
  const liveRouteSamples = routeLatencySnapshot();
  const routeSamples = liveRouteSamples.length > 0
    ? liveRouteSamples
    : readPersistedRouteLatency(path.join(rootDir, 'reports'));
  const routeSources = routeLatencySources(routeSamples);
  const externalFor = (slug: string) =>
    (ctx.externalWork ?? []).filter((w) => w.slug === slug);

  const lang = (
    files: string[], label: string,
  ): { code: string; source: string } => files.length
    ? {
      code: files.map((f) => `// FILE: ${path.relative(rootDir, f)}\n${readIf(f)}`)
        .join('\n').slice(0, 60_000),
      source: `${label}: ${files.length} file(s) (${files.slice(0, 3).map((f) => path.relative(rootDir, f)).join(', ')}${files.length > 3 ? ', …' : ''})`,
    }
    : { code: ' ', source: `${label}: no matching source files in repo (empty scan)` };
  const java = lang(javaFiles, 'java scan');
  const c = lang(cFiles, 'c scan');
  const cpp = lang(cppFiles, 'cpp scan');

  return {
    'ai-ml-engineer': {
      input: { config: {}, values: ctx.metricValues ?? [] },
      inputSource: `patch-attempt metric values (${(ctx.metricValues ?? []).length} real rows)`,
    },
    'backend-agent': {
      input: { spec: { name: String(pkg.name ?? 'vyntheryx'), routes } },
      inputSource: `${routes.length} routes parsed from apps/api/src`,
    },
    'c-engineer': {
      input: { code: c.code, externalWork: externalFor('c-engineer') },
      inputSource: externalFor('c-engineer').length
        ? `${c.source}; ${externalFor('c-engineer').length} scouted external C issue(s) routed here (approval-gated)`
        : c.source,
    },
    'cpp-engineer': {
      input: {
        code: cpp.code, file: cppFile ? path.basename(cppFile) : 'none.cpp',
        externalWork: externalFor('cpp-engineer'),
      },
      inputSource: externalFor('cpp-engineer').length
        ? `${cpp.source}; ${externalFor('cpp-engineer').length} scouted external C++ issue(s) routed here (approval-gated)`
        : cpp.source,
    },
    'database-engineer': {
      input: { dbPath: dbFile ?? ':memory:', sql: sqlParts.join('\n') },
      inputSource: dbFile
        ? `live db ${path.relative(rootDir, dbFile)} + ${sqlParts.length} CREATE TABLE statements`
        : `in-memory integrity + ${sqlParts.length} CREATE TABLE statements from source`,
    },
    'debugging-agent': {
      input: {
        file: path.join(rootDir, 'agents', 'registry.mjs'),
        // One trace per failure, so each is diagnosed (and frameless ones
        // counted) separately instead of merged into a single blob.
        failureTraces: [...(ctx.failureTraces ?? [])],
      },
      inputSource: `syntax check agents/registry.mjs + ${(ctx.failureTraces ?? []).length} real failure traces`,
    },
    'dependency-management-agent': {
      input: { pkgs: workspacePkgs },
      inputSource: `${workspacePkgs.length} workspace package.json files (root + apps/* + packages/*)`,
    },
    'deployment-agent': {
      input: { dockerfile }, inputSource: 'repo Dockerfile',
    },
    'devops-agent': {
      input: {
        workflows,
        yaml: workflows[0]?.yaml ?? '',
        // Real repo files so workflow script references can be checked
        // for existence (missing-script detection needs this evidence).
        knownFiles: ['scripts', 'agents', 'apps']
          .flatMap((d) => findFiles(path.join(rootDir, d), /\.(mjs|cjs|js|sh|py|ts)$/, 2000))
          .map((f) => path.relative(rootDir, f).split(path.sep).join('/')),
      },
      inputSource: workflows.length
        ? `${workflows.length} workflow files cross-audited (${workflowFiles.join(', ')})`
        : 'no workflow files found',
    },
    'documentation-agent': {
      input: { readmePath: path.join(rootDir, 'README.md') },
      inputSource: 'repo README.md',
    },
    'frontend-agent': {
      input: { targetDir: path.join(rootDir, 'apps', 'web') },
      inputSource: 'apps/web markup scan',
    },
    'generative-ai-engineer': {
      input: {
        systemInstruction: corePrompts.slice(0, 4000),
        prompt: ctx.candidateTitle ?? '',
        expectJson: true,
        jsonSchema: { type: 'object' },
      },
      inputSource: 'core-agents.ts + llm-reasoning.ts prompt sources',
    },
    'github-agent': {
      input: {
        targetDir: rootDir,
        commitMessage: (ctx.commitMessages ?? [])[0] ?? '',
        commitMessages: ctx.commitMessages ?? [],
      },
      inputSource: `git branch/status of this checkout + ${(ctx.commitMessages ?? []).length} real commit messages`,
    },
    'idea-intelligence-agent': {
      input: {
        problem: ctx.candidateTitle ?? (ctx.issueTitles ?? [])[0] ?? ' ',
        existingTitles: [...appTitles, ...(ctx.issueTitles ?? [])],
      },
      inputSource: `candidate vs ${appTitles.length} applications + ${(ctx.issueTitles ?? []).length} open issues`,
    },
    'java-engineer': {
      input: { code: java.code, externalWork: externalFor('java-engineer') },
      inputSource: externalFor('java-engineer').length
        ? `${java.source}; ${externalFor('java-engineer').length} scouted external Java issue(s) routed here (approval-gated)`
        : java.source,
    },
    'javascript-engineer': {
      input: { files: jsFiles, file: jsFiles[0] },
      inputSource: `syntax + pattern scan of ${jsFiles.length} real JS files (registry + every agent src/agent.mjs)`,
    },
    // Sweep latencies are injected by runAllAgents from agents measured
    // this sweep, as their own labelled source next to the recorded
    // patch-attempt durations (unlike measurements, never pooled).
    // No budget is passed: none is configured, so the agent reports
    // measurements ('measured') rather than an invented pass.
    'performance-agent': {
      input: {
        latenciesMs: [],
        sources: [
          ...(patchDurations.present
            ? [{
              label: 'patch-attempt durationMs (reports/ml/patch-attempts.jsonl)',
              samples: patchDurations.samples,
            }]
            : []),
          ...routeSources,
        ],
      },
      inputSource: [
        patchDurations.present
          ? `${patchDurations.samples.length} patch-attempt durationMs`
          : 'no patch-attempt durations file',
        routeSamples.length > 0
          ? `${routeSamples.length} measured API route latencies`
          : 'no route latency samples yet (API not hit since boot)',
        'measured agent latencies this sweep',
      ].join(' + '),
    },
    'product-strategist': {
      input: {
        impact: Math.min(100, openIssues * 10),
        frequency: Math.min(100, appTitles.length * 4),
        severity: Math.min(100, (ctx.failureTraces ?? []).length * 20),
        feasibility: 80,
        complexity: Math.min(100, routes.length),
        securityRisk: 20,
      },
      inputSource: `derived from ${openIssues} open issues, ${appTitles.length} apps, ${routes.length} routes`,
    },
    'python-engineer': pyFiles.length
      ? {
        input: { files: pyFiles, file: pyFiles[0] },
        inputSource: `python audit + compile check of ${pyFiles.length} real .py files in applications/`,
      }
      : { input: { code: ' ' }, inputSource: 'python scan: no .py files in applications (empty scan)' },
    'quality-monitoring-agent': {
      input: { targetDir: path.join(rootDir, 'apps') },
      inputSource: 'secret scan over apps/',
    },
    'release-management-agent': {
      input: {
        currentVersion: String(pkg.version ?? '0.0.0'),
        commits: ctx.commitMessages ?? [],
      },
      inputSource: `package.json version + ${(ctx.commitMessages ?? []).length} real commit messages`,
    },
    'research-agent': {
      input: {
        topic: ctx.candidateTitle ?? 'VYNTHERYX',
        corpus: `${readme}\n${readIf(path.join(rootDir, 'CONTRIBUTING.md'))}${docsCorpus}`,
      },
      inputSource: 'README + CONTRIBUTING + docs/*.md corpus',
    },
    'security-agent': {
      input: { targetDir: path.join(rootDir, 'apps') },
      inputSource: 'security scan over apps/',
    },
    'software-architect': {
      input: { targetDir: path.join(rootDir, 'apps', 'api', 'src') },
      inputSource: 'import graph of apps/api/src',
    },
    'testing-agent': {
      input: { targetDir: path.join(rootDir, 'agents', '_shared') },
      inputSource: 'executes agents/_shared test files',
    },
  };
}

function summarise(output: unknown): string {
  const text = JSON.stringify(output ?? {});
  return text.length > 220 ? `${text.slice(0, 220)}…` : text;
}

/**
 * Invoke every one of the 25 agents exactly once. Never throws: a failing
 * agent is recorded as a finding, not allowed to abort the daily run.
 */
export async function runAllAgents(
  rootDir: string,
  ctx: AllAgentsContext = {},
  timeoutMs = 25_000,
): Promise<AgentSweepResult[]> {
  const inputs = buildAgentInputs(rootDir, ctx);
  const results: AgentSweepResult[] = [];
  const latencies: number[] = [];
  for (const slug of ALL_AGENT_SLUGS) {
    const entry = inputs[slug];
    const started = Date.now();
    let ok = false;
    let summary = '';
    let fixApplied: number | undefined;
    let fixRefused: number | undefined;
    let fixVerified: boolean | null | undefined;
    try {
      const entryPath = path.join(rootDir, 'agents', slug, 'src', 'agent.mjs');
      const mod = (await import(pathToFileURL(entryPath).href)) as {
        runAgent?: (i: Record<string, unknown>) => Promise<unknown>;
      };
      if (typeof mod.runAgent !== 'function') throw new Error('no runAgent export');
      // Every agent is asked to FIX, not just detect: verified autofix /
      // remediation artifacts are counted in the sweep report. Fixes are
      // returned as proposals in the output — nothing is written to the
      // repo by the sweep itself; guardrails + human approval ship them.
      const input = slug === 'performance-agent'
        ? {
          ...entry.input,
          fix: true,
          latenciesMs: [...latencies],
          sources: [
            ...((entry.input.sources as unknown[] | undefined) ?? []),
            { label: 'agent sweep latencies this run', samples: [...latencies] },
          ],
        }
        : { ...entry.input, fix: true };
      const output = await Promise.race([
        mod.runAgent(input),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`timeout ${timeoutMs}ms`)), timeoutMs)),
      ]) as { status?: string };
      ok = output?.status !== 'failed';
      summary = summarise(output);
      const fixOut = (output as { fix?: { applied?: unknown[]; refused?: unknown[]; verified?: boolean; verification?: { verified?: boolean } } })?.fix;
      if (fixOut) {
        fixApplied = Array.isArray(fixOut.applied) ? fixOut.applied.length : 0;
        fixRefused = Array.isArray(fixOut.refused) ? fixOut.refused.length : 0;
        fixVerified = fixOut.verified ?? fixOut.verification?.verified ?? null;
        summary = `${summary} | fix: ${fixApplied} applied, ${fixRefused} refused, verified=${fixVerified}`;
      }
    } catch (err) {
      summary = `error: ${err instanceof Error ? err.message : String(err)}`;
    }
    const latencyMs = Date.now() - started;
    latencies.push(latencyMs);
    results.push({ slug, ok, latencyMs, inputSource: entry.inputSource, summary, fixApplied, fixRefused, fixVerified });
  }
  // LLM reasoning layer: rotating cohort over ALL 25 agents (weakest
  // first), capped per sweep for free-tier quota. Deterministic result
  // is ground truth; no gateway / provider failure leaves it standing
  // alone with an honest note — never an invented verdict. Idle
  // (empty-scan) and failed agents are guardrailed in llm-reasoning.
  if (ctx.gateway && llmReasoningEnabled()) {
    const maxCalls = ctx.llmMaxCalls ?? llmReasoningMaxCalls();
    const cohort = (ctx.llmSlugs
      ?? selectLlmCohort(ctx.llmNowMs ?? Date.now(), maxCalls, ctx.llmPrioritySlugs ?? []))
      .slice(0, Math.max(0, maxCalls));
    const evidenceFor = (slug: string): EvidenceQuality => {
      const r = results.find((x) => x.slug === slug);
      if (!r || !r.ok) return 'failed';
      if (/empty scan|no matching source|no \.py files/.test(r.inputSource)) return 'idle';
      return 'real';
    };
    const items = cohort.map((slug) => {
      const r = results.find((x) => x.slug === slug);
      return {
        slug,
        deterministicSummary: r?.summary ?? '',
        context: `Candidate: ${ctx.candidateTitle ?? 'VYNTHERYX'}; open issues: ${ctx.openIssueCount ?? 0}; input: ${r?.inputSource ?? ''}`,
        evidence: evidenceFor(slug),
      };
    });
    const verdicts = await runLlmReasoningSweep(ctx.gateway, items, maxCalls);
    for (const v of verdicts) {
      const r = results.find((x) => x.slug === v.slug);
      if (r) r.summary = `${r.summary} | ${formatLlmVerdict(v)}`;
    }
  }
  return results;
}

export function formatAllAgentsSection(results: AgentSweepResult[]): string {
  const okCount = results.filter((r) => r.ok).length;
  const lines = results.map(
    (r) => `- ${r.ok ? '✅' : '⚠️'} **${r.slug}** (${r.latencyMs}ms, ${r.inputSource}): ${r.summary}`,
  );
  const applied = results.reduce((a, r) => a + (r.fixApplied ?? 0), 0);
  const refused = results.reduce((a, r) => a + (r.fixRefused ?? 0), 0);
  const verifiedAgents = results.filter((r) => r.fixVerified === true).length;
  return [
    `All 25 agents invoked on real repo data: ${okCount}/${results.length} completed clean.`,
    `Fix proposals this sweep: ${applied} applied, ${refused} honestly refused, ${verifiedAgents}/${results.length} agents verified. Proposals only — nothing ships without guardrails + human approval.`,
    ...lines,
  ].join('\n');
}
