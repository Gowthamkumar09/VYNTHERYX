import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { roleAtLeast, type SessionIdentity } from '../security/auth-hardening.js';
import {
  advancedStatus,
  diagnoseCiFailure,
  draftRelease,
  generateTestFile,
  indexRepoFiles,
  loadFailureMemory,
  multiRepoReport,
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
import { analyzeVisualQa, callPlugin, dependencyUpgradePlan, draftDemoSocial, fineTuneDataset, listPlugins, nextLevelEnabled, nextLevelStatus, observabilityReport, recordTrace, runMultiRoundDebate, runSandboxed, sandboxPlan, triageIssue, visualQaPlan } from '../engine/next-level.js';
import { loadAttempts } from '../engine/patch-ml.js';
import { safeResolveWithin } from '../security/validation.js';
import { PLUGIN_CATALOG, validatePluginManifest } from '../engine/plugin-catalog.js';
import {
  approveAndCommentProposal,
  createScoutSolveRun,
  executeScoutSolveRun,
  loadScoutState,
  postCorrectionComment,
  EGG_OS_CORRECTION,
  rejectProposal,
  runIssueScout,
} from '../engine/issue-scout.js';
import { loadAlwaysOnState } from '../engine/always-on.js';
import { TOP12, buildHandoff, continuousImprovement, dashboardSnapshot, dependencySbomScan, devopsDecision, independentQaGate, planOrchestration, projectAccessGuard, routeModel, sandboxPolicy, securityEngineerReport, selfCorrectionDecision } from '../engine/top12.js';
import { readSweepHistory } from '../engine/sweep-history.js';
import { persistedObservability } from '../engine/repo-history.js';
import { logEvent, paginate } from '../observability.js';
import {
  approveMission,
  attachMissionIssue,
  createMission,
  getMission,
  loadMissions,
  missionCounts,
  rehydrateMissionsFromGithub,
  transitionMission,
  type MissionRecord,
} from '../engine/mission-queue.js';

/**
 * Advanced feature pack API. GET /advanced/status and GET /advanced/scout (public GitHub
 * issues only, proposals stripped) are public read-only. Every other route
 * — including reads that expose code excerpts or repo health — requires
 * the operator token via the app-level auth hook, and every POST is a
 * control. Scout auto-comments its grounded exact solution after an
 * operator Run/propose trigger (kill switch + rate limit in engine).
 */
export function registerAdvancedRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  let codeIndex: CodeChunk[] | null = null;
  const repoRoot = path.resolve(rt.config.reportsDir, '..');

  // Render free disk is ephemeral: after a restart the local queue
  // file is gone and the UI said "No missions yet" while the bridged
  // GitHub issue was still open. Rehydrate from those durable issues
  // (throttled in the engine) before reporting the queue. Best-effort:
  // a GitHub failure returns the local queue, never an error page.
  const rehydrateMissions = async () => {
    // Token-gated: without it (tests, unconfigured hosts) never call
    // GitHub or inject real missions into a local/test queue.
    if (!rt.config.githubToken) {
      return {
        missions: loadMissions(rt.config.reportsDir),
        rehydrated: 0,
        error: 'GITHUB_TOKEN not configured; queue rehydration unavailable.',
      };
    }
    try {
      const workspaceId = rt.store.listWorkspaces()[0]?.id;
      if (!workspaceId) throw new Error('No workspace configured');
      const repo = rt.ecosystem.getMainRepoFullName(workspaceId);
      return await rehydrateMissionsFromGithub(
        rt.config.reportsDir,
        repo,
        rt.config.githubToken,
      );
    } catch (err) {
      return {
        missions: loadMissions(rt.config.reportsDir),
        rehydrated: 0,
        error: err instanceof Error ? err.message : 'rehydration unavailable',
      };
    }
  };

  app.get('/api/v1/advanced/status', async () => {
    await rehydrateMissions();
    const alwaysOn = loadAlwaysOnState(rt.config.reportsDir);
    const missions = missionCounts(rt.config.reportsDir);
    return {
      features: [...advancedStatus(), ...nextLevelStatus()],
      missions,
      alwaysOn,
      stateVault: { enabled: rt.stateVault.status().enabled, configured: rt.stateVault.status().configured },
      top12: {
        systems: TOP12,
        dashboard: dashboardSnapshot({
          missionsQueued: missions.queued, missionsDone: missions.done,
          sweepClean: alwaysOn.sweepClean, scoutIssues: alwaysOn.scoutIssues ?? 0,
          heartbeatAt: alwaysOn.heartbeatAt || null, lastError: alwaysOn.lastError,
        }),
        improvement: continuousImprovement(readSweepHistory(rt.config.reportsDir), loadAttempts(rt.config.reportsDir)),
        sandbox: sandboxPolicy('node', ['--version']),
        dependencySbom: (() => {
          const manifests = ['package.json', 'apps/api/package.json', 'apps/web/package.json', 'packages/shared/package.json']
            .map((rel) => ({ path: rel, packageJsonText: (() => { try { return fs.readFileSync(safeResolveWithin(repoRoot, rel), 'utf8'); } catch { return ''; } })() }))
            .filter((m) => m.packageJsonText);
          const scan = dependencySbomScan(manifests);
          return { components: scan.components, findings: scan.findings, verdict: scan.verdict, scope: scan.scope };
        })(),
        honestLimits: 'Sandbox is Node permission model + loopback-only network guard (same-kernel, no container/VM on free host); operator state persists via encrypted GitHub state vault when configured (see docs/STATE_VAULT.md).',
      },
      note: 'Controls are operator-only; visitors see this status only.',
    };
  });

  // Top-12 evaluate: operator-only deterministic gates (QA/router/
  // self-correction/DevOps/orchestrator plan). No writes, no publishing.
  app.post('/api/v1/advanced/top12/evaluate', async (req) => {
    const b = (req.body || {}) as any;
    return {
      plan: b.goal ? planOrchestration(String(b.goal).slice(0, 500), Array.isArray(b.agents) ? b.agents.slice(0, 25) : []) : null,
      qa: b.qa ? independentQaGate(b.qa) : null,
      router: Array.isArray(b.models) ? routeModel(b.models.slice(0, 20), b.task ?? { complexity: 'medium' }) : null,
      selfCorrection: Array.isArray(b.attempts) ? selfCorrectionDecision(b.attempts.slice(0, 10), b.maxAttempts) : null,
      devops: b.devops ? devopsDecision(b.devops) : null,
      handoff: b.handoff ? buildHandoff(b.handoff) : null,
      security: Array.isArray(b.files) ? securityEngineerReport(b.files.slice(0, 50)) : null,
      sbom: Array.isArray(b.manifests) ? dependencySbomScan(b.manifests.slice(0, 30)) : null,
      projectGuard: b.projectGuard ? projectAccessGuard(b.projectGuard) : null,
      sandbox: b.sandbox ? sandboxPolicy(String(b.sandbox.command ?? 'node'), Array.isArray(b.sandbox.args) ? b.sandbox.args.slice(0, 20) : []) : null,
    };
  });

  // Issue Scout: public read of scouted PUBLIC GitHub issues (any repo,
  // follower or not). Draft solver proposals are operator-only and are
  // stripped below for visitors. Running scout/solver and Approve &
  // comment / Reject are operator-only POST controls (401 without token).
  // Regression: this GET was missing from the public-read allowlist in
  // app.ts, so the dashboard 401'd and showed zero issues even while the
  // always-on scout had found 16.
  // VY-014: trust the global hook's resolved identity (primary admin
  // AND named operator/admin accounts) instead of re-checking only
  // the primary token / v1 session, which hid operator data from
  // named accounts. Viewer stays non-operator for sensitive fields.
  // No-token local dev keeps its previous loopback-operator behaviour.
  const isOperator = (req: object) => {
    const identity = (req as { operatorIdentity?: SessionIdentity }).operatorIdentity;
    if (identity) return roleAtLeast(identity.role, 'operator');
    const { apiToken, operatorAccounts, isProduction } = rt.config;
    return !apiToken && operatorAccounts.length === 0 && !isProduction;
  };
  app.get('/api/v1/advanced/scout', async (req) => {
    const scout = loadScoutState(rt.config.reportsDir);
    const visible = isOperator(req)
      ? scout
      : { ...scout, proposals: [], solveRun: null };
    // Opt-in pagination over scouted issues; default returns all.
    const { items, pagination } = paginate(
      visible.issues ?? [],
      req.query as Record<string, unknown>,
    );
    return { scout: { ...visible, issues: items }, pagination };
  });

  // Run scout = refresh external issues, randomly pick ONE, and start
  // the solver immediately. Stage transitions persist to the scout
  // state file, so the dashboard polls GET /advanced/scout (2s while
  // running) and renders the live solving chart. Internal draft only:
  // no external comment/fork/PR; operator approves, human submits.
  app.post('/api/v1/advanced/scout/run', async (_req, reply) => {
    const refreshed = await runIssueScout(rt.config.reportsDir, fetch, rt.config.githubToken);
    const { state, run, alreadyRunning } = createScoutSolveRun(rt.config.reportsDir);
    if (!run) {
      return reply.code(422).send({
        error: refreshed.error
          ? `No scouted issues to solve yet. Scout refresh error: ${refreshed.error}`
          : 'No scouted issues to solve yet. Try again after the next scout refresh.',
        scout: state,
      });
    }
    if (!alreadyRunning) {
      void executeScoutSolveRun(
        rt.config.reportsDir, run.id, rt.gateway, fetch, rt.config.githubToken,
      ).catch((err) => {
        // Failure is persisted on the run itself; still log it so a
        // solver crash is visible in server logs, not only in state.
        logEvent('error', 'scout_solve_run_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
    return reply.code(202).send({ scout: state, solveRun: run, alreadyRunning });
  });

  // Per-issue Solve: same async live-run machinery as Run scout.
  // Grounding + solver attempts + provider fallback routinely take
  // minutes (a real run took ~9 min), so doing this synchronously
  // guaranteed the web client's 30s timeout and left the operator
  // blind. Accept with 202 immediately; the dashboard polls
  // GET /advanced/scout for stages/logs and the final proposal.
  app.post('/api/v1/advanced/scout/propose', async (req, reply) => {
    const body = (req.body || {}) as { url?: string };
    const state = loadScoutState(rt.config.reportsDir);
    const issue = state.issues.find((i) => i.url === body.url);
    if (!issue) {
      return reply.code(404).send({ error: 'Issue not in scout results; run scout first.' });
    }
    const created = createScoutSolveRun(rt.config.reportsDir, Math.random, issue.url);
    if (!created.run) {
      return reply.code(404).send({ error: 'Issue not in scout results; run scout first.' });
    }
    if (created.alreadyRunning) {
      return reply.code(409).send({
        error: `Solver already running on ${created.run.repo}#${created.run.number}; wait for it to finish, then retry.`,
        scout: created.state,
        solveRun: created.run,
        alreadyRunning: true,
      });
    }
    void executeScoutSolveRun(
      rt.config.reportsDir, created.run.id, rt.gateway, fetch, rt.config.githubToken,
    ).catch((err) => {
      logEvent('error', 'scout_solve_run_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
    return reply.code(202).send({
      accepted: true,
      scout: created.state,
      solveRun: created.run,
      alreadyRunning: false,
    });
  });

  // Manual fallback Approve & comment (auto-comment normally does this):
  // posts once, hash-marker dedupe.
  app.post('/api/v1/advanced/scout/approve-comment', async (req, reply) => {
    const body = (req.body || {}) as { url?: string };
    if (!body.url) return reply.code(400).send({ error: 'url is required.' });
    try {
      const proposal = await approveAndCommentProposal(
        rt.config.reportsDir, body.url, fetch, rt.config.githubToken,
      );
      return { proposal, scout: loadScoutState(rt.config.reportsDir) };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : 'Comment failed.' });
    }
  });

  // Operator correction for an already-commented proposal (Scout token).
  app.post('/api/v1/advanced/scout/correction', async (req, reply) => {
    const body = (req.body || {}) as { url?: string; text?: string };
    if (!body.url) return reply.code(400).send({ error: 'url is required.' });
    const text = body.text?.trim()
      || (body.url === 'https://github.com/nat-build-with-oracle/egg-os/issues/7' ? EGG_OS_CORRECTION : '');
    if (!text) return reply.code(400).send({ error: 'correction text is required.' });
    try {
      const proposal = await postCorrectionComment(
        rt.config.reportsDir, body.url, text, fetch, rt.config.githubToken,
      );
      return { proposal, scout: loadScoutState(rt.config.reportsDir) };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : 'Correction failed.' });
    }
  });

  app.post('/api/v1/advanced/scout/reject', async (req, reply) => {
    const body = (req.body || {}) as { url?: string };
    if (!body.url) return reply.code(400).send({ error: 'url is required.' });
    try {
      const proposal = rejectProposal(rt.config.reportsDir, body.url);
      return { proposal, scout: loadScoutState(rt.config.reportsDir) };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Reject failed.' });
    }
  });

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
    // VY-008: confine symlink-safely before reading; a symlinked module
    // (incl. dangling/nested links) is rejected, not followed.
    let full: string;
    try {
      full = safeResolveWithin(repoRoot, rel);
      if (!/\.(ts|mjs)$/.test(rel) || !fs.lstatSync(full).isFile()) {
        return { error: 'modulePath must be an existing .ts/.mjs file inside the repo' };
      }
    } catch {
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

  app.post('/api/v1/advanced/mission/plan', async (req, reply) => {
    const { goal } = (req.body || {}) as { goal?: string };
    try {
      const mission = createMission(rt.config.reportsDir, String(goal ?? ''));
      return { mission, plan: mission.plan };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid mission goal' });
    }
  });

  app.get('/api/v1/advanced/missions', async (req) => {
    const { missions: allMissions, rehydrated, error } =
      await rehydrateMissions();
    const { items: missions, pagination } = paginate(
      allMissions,
      req.query as Record<string, unknown>,
    );
    return {
      missions,
      pagination,
      counts: missionCounts(rt.config.reportsDir),
      rehydrated,
      rehydrateError: error,
      persistence:
        'Queue file in reports/missions (committed by daily runs). Render free disk is ephemeral, so approval bridges to a GitHub issue and the queue rehydrates from those issues after a restart.',
    };
  });

  app.get('/api/v1/advanced/missions/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const mission = getMission(rt.config.reportsDir, id);
    if (!mission) return reply.code(404).send({ error: 'Mission not found' });
    return { mission };
  });

  // Bridge to GitHub so the daily issue-driven queue executes this even
  // if Render restarts and loses its ephemeral queue file. Failure to
  // bridge never un-queues the mission; it stays queued locally and the
  // operator can Retry the bridge after adding the token.
  const bridgeMission = async (mission: MissionRecord): Promise<MissionRecord> => {
    if (mission.issue) return mission;
    try {
      const workspaceId = rt.store.listWorkspaces()[0]?.id;
      if (!workspaceId) throw new Error('No workspace configured');
      const res = await rt.ecosystem.createOrReuseIssue({
        workspaceId,
        title: `[Mission] ${mission.goal}`.slice(0, 180),
        problem:
          `Operator-approved Mission Control mission ${mission.id}. Goal: ${mission.goal}. ` +
          `Plan stages: ${mission.plan.tasks.map((t, i) => `${i + 1}. ${t.title}`).join(' ')}`,
        expectedBehavior:
          'Daily engine executes the smallest verified slice through guardrails, debate, security scan and full tests. Nothing ships on opinion alone.',
        acceptanceCriteria: mission.plan.tasks.flatMap((t) => t.acceptanceCriteria).slice(0, 8),
        category: 'feature',
        priority: 'high',
      });
      return (
        attachMissionIssue(
          rt.config.reportsDir,
          mission.id,
          { number: res.issue.issueNumber, url: res.issue.htmlUrl, created: res.created },
          `Approved, queued, and bridged to GitHub issue #${res.issue.issueNumber} for daily execution.`,
        ) ?? mission
      );
    } catch (err) {
      return (
        attachMissionIssue(
          rt.config.reportsDir,
          mission.id,
          null,
          `Approved and queued locally. GitHub bridge unavailable (${err instanceof Error ? err.message : 'unknown'}); add GITHUB_TOKEN on the host, then Retry GitHub bridge.`,
        ) ?? mission
      );
    }
  };

  app.post('/api/v1/advanced/missions/:id/approve', async (req, reply) => {
    const { id } = req.params as { id: string };
    let mission;
    try {
      mission = approveMission(rt.config.reportsDir, id);
    } catch (err) {
      return reply.code(409).send({ error: err instanceof Error ? err.message : 'Approve failed' });
    }
    mission = await bridgeMission(mission);
    return { mission };
  });

  // Retry: failed -> queued, and/or re-attempt the GitHub bridge for an
  // already-queued mission that approved before the token was added.
  app.post('/api/v1/advanced/missions/:id/retry', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = getMission(rt.config.reportsDir, id);
    if (!existing) return reply.code(404).send({ error: 'Mission not found' });
    try {
      let mission = existing;
      if (mission.status === 'failed') {
        mission = transitionMission(
          rt.config.reportsDir,
          id,
          'queued',
          'Operator retry mission.',
          { executionNote: 'Mission queued by operator.' },
        );
      } else if (mission.status !== 'queued' && mission.status !== 'approved') {
        return reply.code(409).send({
          error: `Mission ${id} cannot retry from ${mission.status}`,
        });
      }
      mission = await bridgeMission(mission);
      return { mission };
    } catch (err) {
      return reply.code(409).send({ error: err instanceof Error ? err.message : 'retry failed' });
    }
  });

  for (const [action, to] of [
    ['reject', 'rejected'],
    ['cancel', 'cancelled'],
  ] as const) {
    app.post(`/api/v1/advanced/missions/:id/${action}`, async (req, reply) => {
      const { id } = req.params as { id: string };
      try {
        const mission = transitionMission(
          rt.config.reportsDir,
          id,
          to,
          `Operator ${action} mission.`,
          { executionNote: `Mission ${to} by operator.` },
        );
        // Close the bridged issue too, or rehydration after the next
        // host restart would resurrect a cancelled mission as queued.
        if (mission.issue && rt.config.githubToken) {
          try {
            const workspaceId = rt.store.listWorkspaces()[0]?.id;
            const repo = workspaceId
              ? rt.ecosystem.getMainRepoFullName(workspaceId)
              : null;
            if (repo) {
              await fetch(
                `https://api.github.com/repos/${repo}/issues/${mission.issue.number}`,
                {
                  method: 'PATCH',
                  headers: {
                    Accept: 'application/vnd.github+json',
                    'User-Agent': 'VYNTHERYX-Mission-Control',
                    Authorization: `Bearer ${rt.config.githubToken}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({ state: 'closed' }),
                },
              );
            }
          } catch {
            // Best-effort; local cancelled record still blocks
            // resurrection until the next disk reset.
          }
        }
        return { mission };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : `${action} failed` });
      }
    });
  }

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
        return { agent, verdict: base.verdict, source: base.source === 'llm' ? 'llm' : 'deterministic', reasons: [`round ${round}: ${String(base.reasons?.[0] ?? 'initial assessment')}`] };
      },
    });
    recordTrace({ ts: Date.now(), kind: 'multi-round-debate', ok: debate.final.decision === 'proceed' });
    const vault = await rt.stateVault.syncNow();
    return { debate, vault };
  });
  app.post('/api/v1/advanced/sandbox/plan', async (req) => {
    const b = (req.body || {}) as any;
    // Plan-only: nothing executes here (VY-017 labelling).
    return {
      executed: false,
      mode: 'plan-only',
      note: 'Plan only — no command was run. POST /api/v1/advanced/sandbox/run executes an allowlisted command (operator-only).',
      plan: sandboxPlan(String(b.command ?? ''), Array.isArray(b.args) ? b.args.map(String) : []),
    };
  });
  // VY-017: runSandboxed wired to a real operator-controlled endpoint
  // (POST => global hook already requires operator+; viewer is 403).
  // Allowlist/env/timeout/output caps and repo confinement live in
  // runSandboxed/sandboxPlan; cwd is resolved inside the repo root
  // and the route timeout is capped well below the engine maximum.
  app.post('/api/v1/advanced/sandbox/run', async (req, reply) => {
    if (!nextLevelEnabled('sandbox')) {
      return reply.code(403).send({ error: 'Sandbox execution disabled (VYNTHERYX_SANDBOX=0)' });
    }
    const b = (req.body || {}) as any;
    const command = String(b.command ?? '');
    const args = Array.isArray(b.args) ? b.args.slice(0, 20).map(String) : [];
    const cwd = path.resolve(repoRoot, String(b.cwd ?? '.').slice(0, 500));
    const timeoutMs = Math.max(1_000, Math.min(Number(b.timeoutMs) || 30_000, 30_000));
    const plan = sandboxPlan(command, args, { cwd, repoRoot });
    const result = await runSandboxed({ command, args, cwd, repoRoot, timeoutMs });
    return { executed: true, mode: 'sandbox-run', plan, result };
  });
  app.post('/api/v1/advanced/visual-qa', async (req) => {
    const b = (req.body || {}) as any;
    return { plan: visualQaPlan(String(b.url ?? '')), report: analyzeVisualQa(Array.isArray(b.checks) ? b.checks.slice(0, 10) : []) };
  });
  app.post('/api/v1/advanced/dependencies/plan', async (req) => {
    const b = (req.body || {}) as any;
    const text = typeof b.packageJson === 'string' ? b.packageJson.slice(0, 100_000) : fs.readFileSync(safeResolveWithin(repoRoot, 'package.json'), 'utf8');
    return { plan: dependencyUpgradePlan(text, b.latest ?? {}) };
  });
  app.post('/api/v1/advanced/triage', async (req) => {
    const b = (req.body || {}) as any;
    return { triage: triageIssue({ title: String(b.title ?? '').slice(0, 300), body: String(b.body ?? '').slice(0, 5000), existing: Array.isArray(b.existing) ? b.existing.slice(0, 200) : [] }) };
  });
  // Operator-only (auth hook). Live traces are in-memory and reset on
  // host restart, so also return persisted sweep/agent/report/ML stats
  // rehydrated from committed repo files — the page is never empty JSON
  // after a restart, and live vs persisted is labelled honestly.
  app.get('/api/v1/advanced/observability', async () => {
    await rt.stateVault.hydrate();
    return {
      report: observabilityReport(),
      persisted: persistedObservability(rt.config.rootDir),
      vault: rt.stateVault.status(),
      liveNote:
        'Traces sync to the encrypted GitHub state vault and restore after a host restart when configured. ' +
        'Persisted stats below are rehydrated from committed repo history.',
    };
  });
  app.post('/api/v1/advanced/observability/trace', async (req) => {
    const b = (req.body || {}) as any;
    const trace = recordTrace({ ts: Date.now(), kind: String(b.kind ?? 'event'), agent: b.agent, provider: b.provider, ok: Boolean(b.ok), durationMs: b.durationMs, costUsd: b.costUsd, quotaUsed: b.quotaUsed, note: b.note });
    const vault = await rt.stateVault.syncNow();
    return { trace, vault };
  });
  app.get('/api/v1/advanced/fine-tune/status', async () => {
    const ds = fineTuneDataset(loadAttempts(rt.config.reportsDir));
    return { count: ds.count, gate: ds.gate, readyToTrain: ds.readyToTrain, status: ds.status, config: ds.config };
  });
  app.get('/api/v1/advanced/plugins', async (req) => {
    const { items, pagination } = paginate(
      listPlugins(),
      req.query as Record<string, unknown>,
    );
    return { plugins: items, pagination };
  });
  // Marketplace foundation (#134): metadata catalog + manifest
  // validation. Nothing here installs or executes third-party code.
  app.get('/api/v1/advanced/plugins/catalog', async () => ({
    catalog: PLUGIN_CATALOG,
    trustModel: 'metadata-only; install/execute requires sandbox isolation (#3) and operator approval',
  }));
  app.post('/api/v1/advanced/plugins/validate', async (req, reply) => {
    const result = validatePluginManifest(req.body);
    if (!result.ok) return reply.code(400).send({ ok: false, errors: result.errors });
    return result;
  });
  app.post('/api/v1/advanced/plugins/call', async (req) => {
    const b = (req.body || {}) as any;
    return callPlugin(String(b.name ?? ''), b.input ?? {}, Array.isArray(b.scopes) ? b.scopes : []);
  });
  app.post('/api/v1/advanced/demo-social/draft', async (req) => {
    const b = (req.body || {}) as any;
    return { draft: draftDemoSocial({ version: b.version, commits: Array.isArray(b.commits) ? b.commits.map(String) : [], liveUrl: b.liveUrl }) };
  });
}
