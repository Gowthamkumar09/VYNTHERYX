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
    features: advancedStatus(),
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
}
