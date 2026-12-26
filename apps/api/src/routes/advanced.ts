import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import {
  advancedStatus,
  diagnoseCiFailure,
  draftRelease,
  generateTestFile,
  indexRepoFiles,
  loadFailureMemory,
  multiRepoReport,
  planMission,
  recallSimilarFailures,
  reviewPullRequest,
  routeProvider,
  runDebate,
  scanSecurity,
  searchCodebase,
  type CodeChunk,
  type DebateVote,
  type RepoHealthInput,
} from '../engine/advanced.js';
import type { PatchFile } from '../engine/patch-guardrails.js';
import { analyzeVisualQa, callPlugin, dependencyUpgradePlan, draftDemoSocial, fineTuneDataset, listPlugins, nextLevelStatus, observabilityReport, recordTrace, runMultiRoundDebate, sandboxPlan, triageIssue, visualQaPlan } from '../engine/next-level.js';
import { loadAttempts } from '../engine/patch-ml.js';

/**
 * Advanced feature pack API. Only GET /advanced/status is public
 * read-only (feature names + enabled flags, no data). Every other route
 * — including reads that expose code excerpts or repo health — requires
 * the operator token via the app-level auth hook, and every POST is a
 * control. Nothing here posts to GitHub or publishes a release; PR
 * comments and release notes are drafts for operator approval.
 */
export function registerAdvancedRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  let codeIndex: CodeChunk[] | null = null;
  const repoRoot = path.resolve(rt.config.reportsDir, '..');

  app.get('/api/v1/advanced/status', async () => ({
    features: [...advancedStatus(), ...nextLevelStatus()],
    note: 'Controls are operator-only; visitors see this status only.',
  }));

  app.post('/api/v1/advanced/debate', async (req) => {
    const body = (req.body || {}) as {
      votes?: DebateVote[];
      guardrailOk?: boolean;
      securityCritical?: boolean;
      judgeScore?: number | null;
    };
    return {
      debate: runDebate((body.votes ?? []).slice(0, 10), {
        guardrailOk: body.guardrailOk,
        securityCritical: body.securityCritical,
        judgeScore: body.judgeScore ?? null,
      }),
    };
  });

  app.post('/api/v1/advanced/memory/search', async (req) => {
    const { query } = (req.body || {}) as { query?: string };
    const q = String(query ?? '').slice(0, 300);
    codeIndex ??= indexRepoFiles(repoRoot);
    return {
      hits: searchCodebase(codeIndex, q, 5),
      failures: recallSimilarFailures(
        loadFailureMemory(rt.config.reportsDir),
        q,
        3,
      ),
      indexedChunks: codeIndex.length,
    };
  });

  app.post('/api/v1/advanced/ci/diagnose', async (req) => {
    const { log } = (req.body || {}) as { log?: string };
    return { diagnosis: diagnoseCiFailure(String(log ?? '').slice(0, 50_000)) };
  });

  app.post('/api/v1/advanced/tests/generate', async (req) => {
    const { modulePath } = (req.body || {}) as { modulePath?: string };
    const rel = String(modulePath ?? '').replace(/\\/g, '/');
    const full = path.resolve(repoRoot, rel);
    if (
      !full.startsWith(repoRoot + path.sep) ||
      !/\.(ts|mjs)$/.test(rel) ||
      !fs.existsSync(full)
    ) {
      return { error: 'modulePath must be an existing .ts/.mjs file inside the repo' };
    }
    const generated = generateTestFile({
      modulePath: rel,
      source: fs.readFileSync(full, 'utf8').slice(0, 60_000),
    });
    return { generated, note: 'Draft only; not written to disk by this route.' };
  });

  app.post('/api/v1/advanced/security/scan', async (req) => {
    const { files } = (req.body || {}) as { files?: PatchFile[] };
    const bounded = (files ?? []).slice(0, 50).map((f) => ({
      relativePath: String(f.relativePath).slice(0, 300),
      content: String(f.content ?? '').slice(0, 60_000),
    }));
    return { scan: scanSecurity(bounded) };
  });

  app.post('/api/v1/advanced/pr/review', async (req) => {
    const body = (req.body || {}) as {
      title?: string;
      author?: string;
      files?: PatchFile[];
    };
    return {
      review: reviewPullRequest({
        title: String(body.title ?? 'Pull request').slice(0, 200),
        author: body.author ? String(body.author).slice(0, 80) : undefined,
        files: (body.files ?? []).slice(0, 50).map((f) => ({
          relativePath: String(f.relativePath).slice(0, 300),
          content: String(f.content ?? '').slice(0, 60_000),
        })),
      }),
    };
  });

  app.post('/api/v1/advanced/mission/plan', async (req) => {
    const { goal } = (req.body || {}) as { goal?: string };
    return { plan: planMission(String(goal ?? '')) };
  });

  app.post('/api/v1/advanced/repos/health', async (req) => {
    const { repos } = (req.body || {}) as { repos?: RepoHealthInput[] };
    return { report: multiRepoReport((repos ?? []).slice(0, 200)) };
  });

  app.post('/api/v1/advanced/router/route', async (req) => {
    const body = (req.body || {}) as {
      title?: string;
      category?: string;
      promptChars?: number;
      targetFiles?: number;
    };
    return {
      decision: routeProvider({
        title: body.title,
        category: body.category,
        promptChars: body.promptChars,
        targetFiles: body.targetFiles,
        availableProviderIds: rt.gateway
          .getEnvironmentProviders()
          .map((p) => p.id),
      }),
    };
  });

  app.post('/api/v1/advanced/release/draft', async (req) => {
    const body = (req.body || {}) as {
      currentVersion?: string;
      commits?: string[];
    };
    return {
      release: draftRelease({
        currentVersion: String(body.currentVersion ?? 'v1.0.0'),
        commits: (body.commits ?? []).slice(0, 100).map(String),
      }),
    };
  });

  // Next-level pack (voice skipped): all operator-only except status.
  app.post('/api/v1/advanced/debate/multi-round', async (req) => {
    const b = (req.body || {}) as any;
    const votes = Array.isArray(b.votes) ? b.votes.slice(0, 5) : [];
    const debate = await runMultiRoundDebate({
      agents: votes.map((v: any) => String(v.agent)),
      maxRounds: b.maxRounds,
      signals: { guardrailOk: b.guardrailOk, securityCritical: b.securityCritical, judgeScore: b.judgeScore ?? null },
      voter: async (agent, round) => {
        const base = votes.find((v: any) => String(v.agent) === agent) ?? { verdict: 'revise' };
        return { agent, verdict: base.verdict, reasons: [`round ${round}: ${String(base.reasons?.[0] ?? 'initial assessment')}`] };
      },
    });
    recordTrace({ ts: Date.now(), kind: 'multi-round-debate', ok: debate.final.decision === 'proceed' });
    return { debate };
  });
  app.post('/api/v1/advanced/sandbox/plan', async (req) => {
    const b = (req.body || {}) as any;
    return { plan: sandboxPlan(String(b.command ?? ''), Array.isArray(b.args) ? b.args.map(String) : []) };
  });
  app.post('/api/v1/advanced/visual-qa', async (req) => {
    const b = (req.body || {}) as any;
    return { plan: visualQaPlan(String(b.url ?? '')), report: analyzeVisualQa(Array.isArray(b.checks) ? b.checks.slice(0, 10) : []) };
  });
  app.post('/api/v1/advanced/dependencies/plan', async (req) => {
    const b = (req.body || {}) as any;
    const text = typeof b.packageJson === 'string' ? b.packageJson.slice(0, 100_000) : fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8');
    return { plan: dependencyUpgradePlan(text, b.latest ?? {}) };
  });
  app.post('/api/v1/advanced/triage', async (req) => {
    const b = (req.body || {}) as any;
    return { triage: triageIssue({ title: String(b.title ?? '').slice(0, 300), body: String(b.body ?? '').slice(0, 5000), existing: Array.isArray(b.existing) ? b.existing.slice(0, 200) : [] }) };
  });
  app.get('/api/v1/advanced/observability', async () => ({ report: observabilityReport() }));
  app.post('/api/v1/advanced/observability/trace', async (req) => {
    const b = (req.body || {}) as any;
    return { trace: recordTrace({ ts: Date.now(), kind: String(b.kind ?? 'event'), agent: b.agent, provider: b.provider, ok: Boolean(b.ok), durationMs: b.durationMs, costUsd: b.costUsd, quotaUsed: b.quotaUsed, note: b.note }) };
  });
  app.get('/api/v1/advanced/fine-tune/status', async () => {
    const ds = fineTuneDataset(loadAttempts(rt.config.reportsDir));
    return { count: ds.count, gate: ds.gate, readyToTrain: ds.readyToTrain, status: ds.status, config: ds.config };
  });
  app.get('/api/v1/advanced/plugins', async () => ({ plugins: listPlugins() }));
  app.post('/api/v1/advanced/plugins/call', async (req) => {
    const b = (req.body || {}) as any;
    return callPlugin(String(b.name ?? ''), b.input ?? {}, Array.isArray(b.scopes) ? b.scopes : []);
  });
  app.post('/api/v1/advanced/demo-social/draft', async (req) => {
    const b = (req.body || {}) as any;
    return { draft: draftDemoSocial({ version: b.version, commits: Array.isArray(b.commits) ? b.commits.map(String) : [], liveUrl: b.liveUrl }) };
  });
}
