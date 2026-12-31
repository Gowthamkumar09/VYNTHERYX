import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { redactAdvancedText, runDebate, type DebateResult, type DebateVote } from './advanced.js';
import { networkGuardPath, nodeSandboxArgs, SANDBOX_ISOLATION_NOTE } from '../security/sandbox-guard.js';
import { textEmbedding, type PatchAttemptRow } from './patch-ml.js';

/**
 * Next-level pack v1 (2026-12-26), Voice Mission Control deliberately
 * skipped by owner choice: multi-round debate, sandbox execution, visual
 * QA, dependency upgrades, issue triage, observability, fine-tune
 * pipeline, MCP plugins, demo/social drafts.
 * Rules: deterministic-first, bounded, advisory/draft by default, no
 * secrets in outputs, nothing posts/publishes without operator approval,
 * guardrails + executed tests still decide what ships.
 */
export const NEXT_LEVEL_FEATURES = [
  { id: 'multi-round-debate', name: 'Multi-round agent debate', env: 'VYNTHERYX_MULTI_ROUND_DEBATE' },
  { id: 'sandbox', name: 'Sandbox execution', env: 'VYNTHERYX_SANDBOX' },
  { id: 'visual-qa', name: 'Visual QA agent', env: 'VYNTHERYX_VISUAL_QA' },
  { id: 'dependency-bot', name: 'Dependency upgrade bot', env: 'VYNTHERYX_DEPENDENCY_BOT' },
  { id: 'issue-triage', name: 'Issue auto-triage', env: 'VYNTHERYX_ISSUE_TRIAGE' },
  { id: 'observability', name: 'Observability dashboard', env: 'VYNTHERYX_OBSERVABILITY' },
  { id: 'fine-tune', name: 'Fine-tuned patch model pipeline', env: 'VYNTHERYX_FINE_TUNE' },
  { id: 'mcp-plugins', name: 'MCP plugin system', env: 'VYNTHERYX_MCP_PLUGINS' },
  { id: 'demo-social', name: 'Demo / social generator', env: 'VYNTHERYX_DEMO_SOCIAL' },
] as const;
export type NextLevelFeatureId = (typeof NEXT_LEVEL_FEATURES)[number]['id'];
export function nextLevelEnabled(id: NextLevelFeatureId, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.VYNTHERYX_ADVANCED === '0' || env.VYNTHERYX_NEXT_LEVEL === '0') return false;
  const f = NEXT_LEVEL_FEATURES.find((x) => x.id === id);
  return f ? env[f.env] !== '0' : false;
}
export function nextLevelStatus(env: NodeJS.ProcessEnv = process.env) {
  return NEXT_LEVEL_FEATURES.map((f) => ({ id: f.id, name: f.name, enabled: nextLevelEnabled(f.id, env), optOutEnv: `${f.env}=0` }));
}
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
function cosine(a: number[], b: number[]): number {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { d += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

// 1. Multi-round debate: voters see prior round dissent and may revise.
// Bounded rounds (<=3) and calls (<=15); voter is injected so daily loop
// can use core agents and tests stay deterministic with no AI keys.
export interface DebateRound { round: number; votes: DebateVote[]; result: DebateResult }
export async function runMultiRoundDebate(params: {
  agents: string[];
  maxRounds?: number;
  signals?: { guardrailOk?: boolean; securityCritical?: boolean; judgeScore?: number | null };
  voter: (agent: string, round: number, prior: DebateRound[]) => Promise<DebateVote>;
}): Promise<{ rounds: DebateRound[]; final: DebateResult; callsUsed: number; stoppedEarly: boolean }> {
  const agents = params.agents.slice(0, 5);
  const maxRounds = clamp(Math.floor(params.maxRounds ?? 3), 1, 3);
  const rounds: DebateRound[] = [];
  let calls = 0;
  for (let round = 1; round <= maxRounds; round++) {
    const votes: DebateVote[] = [];
    for (const agent of agents) {
      if (calls >= 15) break;
      calls++;
      const v = await params.voter(agent, round, rounds);
      votes.push({ ...v, agent, reasons: (v.reasons ?? []).slice(0, 3).map((r) => redactAdvancedText(String(r)).slice(0, 200)) });
    }
    const result = runDebate(votes, params.signals);
    rounds.push({ round, votes, result });
    // Stop when consensus is strong or veto makes more rounds pointless.
    if (result.veto || Math.abs(result.score) >= 60 || votes.every((v) => v.verdict === votes[0]?.verdict)) {
      return { rounds, final: result, callsUsed: calls, stoppedEarly: round < maxRounds };
    }
  }
  return { rounds, final: rounds[rounds.length - 1].result, callsUsed: calls, stoppedEarly: false };
}

// 2. Sandbox execution: allowlisted commands, stripped env (no secrets),
// timeout + output cap, cwd must stay inside repo. Honest limit: process
// isolation only — not a container/VM; network is not blocked by Node.
const SANDBOX_COMMANDS = new Set(['node', 'npm']);
const NPM_ALLOWED = new Set(['test', 'run', 'run-script']);
const NODE_DENIED_FLAGS = [
  '-e', '--eval', '-p', '--print', '--import', '--require', '-r',
  '--inspect', '--inspect-brk', '--permission', '--experimental-permission',
  '--allow-fs-read', '--allow-fs-write', '--allow-child-process',
  '--allow-worker', '--allow-addons', '--loader', '--experimental-loader',
  '--input-type', '--max-old-space-size',
];
export const SANDBOX_MAX_OLD_SPACE_MB = 256;
export interface SandboxResult { ok: boolean; exitCode: number | null; timedOut: boolean; stdoutTail: string; stderrTail: string; durationMs: number; note: string }
export function sandboxPlan(command: string, args: string[] = [], opts: { cwd?: string; repoRoot?: string } = {}) {
  const clean = args.slice(0, 20);
  const deniedFlag = clean.some((a) => NODE_DENIED_FLAGS.some((f) => a === f || a.startsWith(`${f}=`)));
  const npmOk = command !== 'npm' || (NPM_ALLOWED.has(clean[0] ?? '') &&
    !clean.some((a) => /^(install|i|ci|exec|publish|link|rebuild)$/.test(a)));
  const allowed = SANDBOX_COMMANDS.has(command) && !deniedFlag && npmOk &&
    clean.every((a) => !/[\0\n\r]/.test(a));
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const repoRoot = path.resolve(opts.repoRoot ?? cwd);
  const guardArgs = nodeSandboxArgs({
    readPaths: [repoRoot],
    writePaths: [cwd, process.env.TMPDIR || '/tmp'],
    heapMb: SANDBOX_MAX_OLD_SPACE_MB,
  });
  const effectiveArgs = command === 'node' ? [...guardArgs, ...clean] : clean;
  return { allowed, command, args: clean, effectiveArgs, envKeys: ['PATH', 'HOME', 'TMPDIR', 'LANG'], timeoutMs: 120_000, outputCapChars: 20_000,
    resourceLimits: { maxOldSpaceMb: SANDBOX_MAX_OLD_SPACE_MB, timeoutMs: 120_000, outputCapChars: 20_000, processGroupKill: true },
    networkGuard: command === 'node' ? 'loopback-only preload' : 'loopback-only NODE_OPTIONS preload for npm-spawned Node',
    isolation: SANDBOX_ISOLATION_NOTE };
}
export async function runSandboxed(params: { command: string; args?: string[]; cwd: string; repoRoot: string; timeoutMs?: number }): Promise<SandboxResult> {
  const started = Date.now();
  const plan = sandboxPlan(params.command, params.args ?? [], { cwd: params.cwd, repoRoot: params.repoRoot });
  const repoRoot = path.resolve(params.repoRoot);
  let cwd = path.resolve(params.cwd);
  try { cwd = fs.realpathSync(cwd); } catch { /* existence checked by spawn */ }
  let realRoot = repoRoot;
  try { realRoot = fs.realpathSync(repoRoot); } catch { /* keep resolved */ }
  const inside = cwd === realRoot || cwd.startsWith(realRoot + path.sep);
  // Node entrypoint (first non-flag arg) must also stay inside the repo.
  const entry = params.command === 'node' ? (params.args ?? []).find((a) => !a.startsWith('-')) : undefined;
  const entryInside = !entry || (() => {
    const full = path.resolve(cwd, entry);
    return full === realRoot || full.startsWith(realRoot + path.sep);
  })();
  if (!plan.allowed || !inside || !entryInside) {
    return { ok: false, exitCode: null, timedOut: false, stdoutTail: '', stderrTail: 'sandbox: command/flags not allowlisted or cwd/entrypoint outside repo', durationMs: 0, note: plan.isolation };
  }
  const env: NodeJS.ProcessEnv = {};
  for (const k of plan.envKeys) if (process.env[k]) env[k] = process.env[k];
  env.CI = '1'; env.NO_COLOR = '1';
  // Controlled value only (parent NODE_OPTIONS never inherited). For npm,
  // spawned Node processes inherit the heap cap + loopback network guard;
  // npm itself cannot use --permission because it must spawn scripts.
  const guardImport = networkGuardPath();
  env.NODE_OPTIONS = `--max-old-space-size=${SANDBOX_MAX_OLD_SPACE_MB}${params.command === 'npm' && guardImport ? ` --import=${guardImport}` : ''}`;
  return new Promise((resolve) => {
    const child = spawn(params.command, plan.effectiveArgs, { cwd, env, shell: false, detached: process.platform !== 'win32' });
    let out = '', err = '', timedOut = false;
    const killTree = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, clamp(params.timeoutMs ?? 120_000, 1_000, 300_000));
    child.stdout.on('data', (d) => { out = (out + d).slice(-20_000); });
    child.stderr.on('data', (d) => { err = (err + d).slice(-20_000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, exitCode: null, timedOut, stdoutTail: redactAdvancedText(out), stderrTail: redactAdvancedText(String(e)), durationMs: Date.now() - started, note: plan.isolation }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0 && !timedOut, exitCode: code, timedOut, stdoutTail: redactAdvancedText(out), stderrTail: redactAdvancedText(err), durationMs: Date.now() - started, note: plan.isolation }); });
  });
}

// 3. Visual QA: viewport plan + analysis of supplied screenshot/check
// results. A pass is evidence-based: empty or desktop-only checks can
// never pass (that is how a clipped mobile heading shipped). Capture is
// done by caller/browser; the executed source audit lives in
// visual-qa.ts and runs in tests + the daily website gate.
export interface VisualCheck {
  viewport: string; width: number; height: number;
  horizontalOverflow?: boolean; consoleErrors?: number;
  smallestTapTargetPx?: number; lowContrastTexts?: number;
  screenshotPath?: string; clippedHeadings?: number; blankErrors?: number;
  fakeEndpoints?: number; mockData?: boolean; shellPagesMissing?: string[];
}
export function visualQaPlan(url: string) {
  const safe = /^https?:\/\//.test(url) ? url.slice(0, 300) : '';
  return { url: safe, viewports: [
    { name: 'mobile', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'desktop', width: 1440, height: 900 },
  ], checks: ['horizontal-overflow', 'console-errors', 'tap-targets>=44px', 'contrast', 'clipped-headings', 'blank-errors', 'fake-endpoints', 'mock-data', 'shell-pages-wired', 'screenshot-diff'] };
}
export function analyzeVisualQa(checks: VisualCheck[]) {
  const issues: string[] = [];
  const supplied = checks.slice(0, 10);
  if (supplied.length === 0) issues.push('no visual checks supplied: empty evidence cannot pass');
  if (!supplied.some((c) => c.width <= 430)) issues.push('missing mobile viewport check (<=430px): mobile perfect is unverified');
  if (!supplied.some((c) => c.width >= 1024)) issues.push('missing desktop viewport check (>=1024px)');
  for (const c of supplied) {
    if (c.horizontalOverflow === undefined) issues.push(`${c.viewport}: horizontal overflow not checked`);
    else if (c.horizontalOverflow) issues.push(`${c.viewport}: horizontal overflow`);
    if (c.consoleErrors === undefined) issues.push(`${c.viewport}: console errors not checked`);
    else if (c.consoleErrors > 0) issues.push(`${c.viewport}: ${c.consoleErrors} console error(s)`);
    if (c.smallestTapTargetPx === undefined) issues.push(`${c.viewport}: tap targets not checked`);
    else if (c.smallestTapTargetPx < 44) issues.push(`${c.viewport}: tap target ${c.smallestTapTargetPx}px < 44px`);
    if (c.lowContrastTexts === undefined) issues.push(`${c.viewport}: contrast not checked`);
    else if (c.lowContrastTexts > 0) issues.push(`${c.viewport}: ${c.lowContrastTexts} low-contrast text(s)`);
    if ((c.clippedHeadings ?? 0) > 0) issues.push(`${c.viewport}: ${c.clippedHeadings} clipped heading(s)`);
    if ((c.blankErrors ?? 0) > 0) issues.push(`${c.viewport}: ${c.blankErrors} blank error message(s)`);
    if ((c.fakeEndpoints ?? 0) > 0) issues.push(`${c.viewport}: ${c.fakeEndpoints} fake endpoint call(s)`);
    if (c.mockData) issues.push(`${c.viewport}: mock/sample data shown as real`);
    if ((c.shellPagesMissing ?? []).length > 0) issues.push(`${c.viewport}: shell pages missing: ${(c.shellPagesMissing ?? []).join(', ')}`);
    if (!c.screenshotPath) issues.push(`${c.viewport}: no screenshot evidence supplied`);
  }
  return { passed: issues.length === 0, issues, checkedViewports: supplied.length, summary: issues.length ? `Visual QA: ${issues.length} issue(s).` : 'Visual QA: mobile + desktop evidence passed.' };
}

// 4. Dependency upgrade bot: plan only + test/rollback contract. Applying
// an upgrade still goes through patch guardrails + full tests.
export function dependencyUpgradePlan(packageJsonText: string, latest: Record<string, string> = {}) {
  let pkg: any = {};
  try { pkg = JSON.parse(packageJsonText); } catch { return { error: 'invalid package.json', upgrades: [] as any[] }; }
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const major = (v: string) => { const m = String(v).replace(/^[^\d]*/, '').match(/^(\d+)/); return m ? Number(m[1]) : null; };
  const upgrades = Object.entries(deps).slice(0, 100).map(([name, current]) => {
    const target = latest[name];
    const kind = !target ? 'unknown-latest' : major(String(current)) !== major(target) ? 'major' : 'minor-patch';
    return { name, current: String(current), target: target ?? null, kind, risk: kind === 'major' ? 'high' : kind === 'minor-patch' ? 'low' : 'unknown' };
  }).filter((u) => u.target && u.target !== u.current.replace(/^[^\d]*/, ''));
  return { upgrades, steps: ['branch/snapshot current lockfile', 'upgrade one package at a time (low risk first)', 'run typecheck + full tests in sandbox', 'on failure: rollback package.json + lockfile, record failure memory', 'never auto-merge major upgrades without operator approval'], maxPerRun: 3 };
}

// 5. Issue auto-triage draft (labels/priority/agent/duplicates).
export function triageIssue(params: { title: string; body?: string; existing?: { number: number; title: string }[] }) {
  const text = `${params.title} ${params.body ?? ''}`.toLowerCase();
  const labels: string[] = [];
  let agent = 'backend-agent'; let priority = 'medium';
  if (/security|secret|token|auth|injection|xss|vulnerab/.test(text)) { labels.push('security'); agent = 'security-agent'; priority = 'critical'; }
  else if (/test|coverage|flaky/.test(text)) { labels.push('testing'); agent = 'testing-agent'; }
  else if (/ui|css|mobile|layout|overflow|design/.test(text)) { labels.push('frontend'); agent = 'frontend-agent'; }
  else if (/docs|readme|typo/.test(text)) { labels.push('documentation'); agent = 'documentation-agent'; priority = 'low'; }
  else if (/bug|crash|error|fail|broken/.test(text)) labels.push('bug');
  else labels.push('enhancement');
  if (/urgent|production|down|critical/.test(text)) priority = 'critical';
  const emb = textEmbedding(params.title);
  const duplicates = (params.existing ?? []).slice(0, 200)
    .map((e) => ({ number: e.number, title: e.title.slice(0, 160), similarity: Number(cosine(emb, textEmbedding(e.title)).toFixed(3)) }))
    .filter((d) => d.similarity >= 0.72).sort((a, b) => b.similarity - a.similarity).slice(0, 5);
  return { labels, priority, assignedAgent: agent, duplicates, draftComment: `Triage draft: ${labels.join(', ')} · priority ${priority} · suggested agent ${agent}${duplicates.length ? ` · possible duplicate of #${duplicates[0].number}` : ''}.`, requiresApprovalToPost: true };
}

// 6. Observability: bounded in-memory traces + aggregates.
export interface TraceEvent { ts: number; kind: string; agent?: string; provider?: string; ok: boolean; durationMs?: number; costUsd?: number; quotaUsed?: number; note?: string }
const traces: TraceEvent[] = [];
export function recordTrace(e: TraceEvent): TraceEvent {
  const clean = { ...e, kind: String(e.kind).slice(0, 60), note: e.note ? redactAdvancedText(e.note).slice(0, 200) : undefined };
  traces.push(clean); if (traces.length > 1000) traces.splice(0, traces.length - 1000);
  return clean;
}
export function observabilityReport(events: TraceEvent[] = traces) {
  const byAgent: Record<string, { total: number; ok: number; successRate: number }> = {};
  const byProvider: Record<string, { total: number; ok: number; quotaUsed: number }> = {};
  let cost = 0;
  for (const e of events) {
    cost += e.costUsd ?? 0;
    if (e.agent) { byAgent[e.agent] ??= { total: 0, ok: 0, successRate: 0 }; byAgent[e.agent].total++; if (e.ok) byAgent[e.agent].ok++; }
    if (e.provider) { byProvider[e.provider] ??= { total: 0, ok: 0, quotaUsed: 0 }; byProvider[e.provider].total++; if (e.ok) byProvider[e.provider].ok++; byProvider[e.provider].quotaUsed += e.quotaUsed ?? 0; }
  }
  for (const a of Object.values(byAgent)) a.successRate = a.total ? Number((a.ok / a.total).toFixed(3)) : 0;
  return { totalEvents: events.length, successRate: events.length ? Number((events.filter((e) => e.ok).length / events.length).toFixed(3)) : 0, totalCostUsd: Number(cost.toFixed(4)), byAgent, byProvider, recent: events.slice(-20) };
}
export function clearTracesForTest() { traces.length = 0; }
export function listTraces(): TraceEvent[] { return traces.map((t) => ({ ...t })); }
export function restoreTraces(events: TraceEvent[]): void {
  const byKey = new Map<string, TraceEvent>();
  for (const e of [...traces, ...(events ?? [])]) {
    if (!e || typeof e.ts !== 'number' || typeof e.kind !== 'string') continue;
    byKey.set(`${e.ts}|${e.kind}|${e.agent ?? ''}|${e.note ?? ''}`, {
      ts: e.ts, kind: String(e.kind).slice(0, 60), agent: e.agent, provider: e.provider,
      ok: Boolean(e.ok), durationMs: e.durationMs, costUsd: e.costUsd,
      quotaUsed: e.quotaUsed, note: e.note ? redactAdvancedText(e.note).slice(0, 200) : undefined,
    });
  }
  traces.length = 0;
  traces.push(...[...byKey.values()].sort((a, b) => a.ts - b.ts).slice(-1000));
}

// 7. Fine-tune pipeline: export patch-attempt rows as instruction data,
// honest gate — no training claim until enough real labelled rows.
export function fineTuneDataset(rows: PatchAttemptRow[], gate = 200) {
  const trainable = rows.filter((r: any) => r && (r.outcome === 'verified' || r.outcome === 'failed'));
  const examples = trainable.slice(0, 5000).map((r: any) => ({
    instruction: `Predict patch success and explain risks. Category=${r.category ?? 'unknown'} provider=${r.provider ?? 'unknown'} files=${r.filesChanged ?? '?'} diff=${r.diffLines ?? '?'}`,
    output: r.outcome === 'verified' ? 'Likely to pass guardrails and tests.' : 'High failure risk; revise before shipping.',
    label: r.outcome,
  }));
  return { examples, count: examples.length, gate, readyToTrain: examples.length >= gate, status: examples.length >= gate ? 'ready: export JSONL and train small model on free GPU (Colab/Kaggle), evaluate vs ML predictor before use' : `collecting: ${examples.length}/${gate} real labelled attempts — not trained yet, ML predictor + judge carry it`, config: { baseModel: 'small open model (<=3B) LoRA', epochs: 2, eval: 'chronological holdout, must beat patch-ml AUC' } };
}
export function exportFineTuneJsonl(reportsDir: string, rows: PatchAttemptRow[]): string {
  const ds = fineTuneDataset(rows);
  const dir = path.join(reportsDir, 'ml'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'fine-tune-dataset.jsonl');
  fs.writeFileSync(file, ds.examples.map((e) => JSON.stringify(e)).join('\n') + (ds.examples.length ? '\n' : ''));
  return file;
}

// 8. MCP plugin system: registry with permission scopes; unknown or
// unscoped tools are denied. Built-ins are read/draft only.
export type PluginScope = 'read' | 'draft' | 'operator';
export interface PluginTool { name: string; description: string; scope: PluginScope; handler: (input: any) => unknown }
const plugins = new Map<string, PluginTool>();
export function registerPlugin(tool: PluginTool): boolean {
  if (!/^[a-z0-9][a-z0-9._-]{1,60}$/.test(tool.name) || plugins.has(tool.name)) return false;
  plugins.set(tool.name, tool); return true;
}
export function listPlugins() { return [...plugins.values()].map(({ name, description, scope }) => ({ name, description, scope })); }
export async function callPlugin(name: string, input: unknown, granted: PluginScope[]) {
  const tool = plugins.get(name);
  if (!tool) return { ok: false, error: 'unknown plugin tool' };
  if (!granted.includes(tool.scope)) return { ok: false, error: `missing scope: ${tool.scope}` };
  return { ok: true, result: await tool.handler(input ?? {}) };
}
registerPlugin({ name: 'vyntheryx.triage', description: 'Draft issue triage', scope: 'draft', handler: (i) => triageIssue({ title: String(i?.title ?? ''), body: i?.body, existing: i?.existing }) });
registerPlugin({ name: 'vyntheryx.visual-qa', description: 'Analyze visual QA checks', scope: 'read', handler: (i) => analyzeVisualQa(Array.isArray(i?.checks) ? i.checks : []) });
registerPlugin({ name: 'vyntheryx.observability', description: 'Observability report', scope: 'read', handler: () => observabilityReport() });

// 10. Demo/social generator: drafts only, approval-gated, never posts.
export function draftDemoSocial(params: { version?: string; commits?: string[]; liveUrl?: string }) {
  const commits = (params.commits ?? []).slice(0, 20).map((c) => redactAdvancedText(String(c)).slice(0, 160));
  const highlights = commits.slice(0, 5);
  const version = String(params.version ?? 'latest').slice(0, 30);
  return {
    requiresApprovalToPost: true,
    linkedin: `VYNTHERYX ${version} is live.\n\n${highlights.map((h) => `• ${h}`).join('\n')}\n\n25 specialist agents, self-improving daily, guardrails + tests decide what ships.${params.liveUrl ? `\nLive: ${params.liveUrl}` : ''}\n#AI #AgenticAI #BuildInPublic #OpenSource`,
    x: `VYNTHERYX ${version}: ${highlights[0] ?? 'new advanced features'} — 25 agents improving themselves daily. #AI #AgenticAI #BuildInPublic`.slice(0, 280),
    videoScript: [
      { scene: 1, seconds: 5, visual: 'Hero phone/logo, title card', voice: `VYNTHERYX ${version} is here.` },
      { scene: 2, seconds: 20, visual: 'Floating feature cards erupting from phone', voice: highlights.join('. ') || 'New advanced agent features.' },
      { scene: 3, seconds: 10, visual: 'Tests green, agents voting', voice: 'Guardrails and tests decide what ships. Nothing posts without approval.' },
      { scene: 4, seconds: 5, visual: 'CTA follow/star', voice: 'Follow the build.' },
    ],
  };
}
