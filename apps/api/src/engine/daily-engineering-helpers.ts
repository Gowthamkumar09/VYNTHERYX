import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DailyEngineeringReportDTO, IssueCategory } from '@vyntheryx/shared';
import type { BuildArtifactEvidence } from './patch-guardrails.js';
import type { VisualQaFile } from './visual-qa.js';
import { buildChildEnv } from '../security/child-env.js';

/**
 * Pure/bounded helpers extracted from daily-engineering.ts (Slice 5,
 * god-file split #65/C10). Behaviour is unchanged; daily-engineering.ts
 * re-exports every name so existing imports keep working.
 */
export const execFileAsync = promisify(execFile);

/** Default wall-clock budget for one engine run's task loop (20 min).
 * Raised from 12: pre-task inspection + 2 tasks ate 6.5min on
 * 2026-12-31 and missions deferred unfinished. Actions wall-clock is
 * free; LLM quota is bounded by task count/caps, not minutes. */
export const DEFAULT_DAILY_BUDGET_MS = 20 * 60_000;
/** Never start a task with less than this much budget left. */
export const MIN_TASK_BUDGET_MS = 90_000;

export function dailyBudgetMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = Number(env.VYNTHERYX_DAILY_BUDGET_MS);
  return Number.isFinite(raw) && raw >= 60_000 ? raw : DEFAULT_DAILY_BUDGET_MS;
}

export function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/** True when enough budget remains to start another task. */
export function canStartTask(elapsedMs: number, budgetMs: number): boolean {
  return budgetMs - elapsedMs >= MIN_TASK_BUDGET_MS;
}

/** Budget slice reserved per pending approved-mission task. */
export const MISSION_RESERVE_PER_TASK_MS = 4 * 60_000;
/** A non-mission repair retry is denied once the task ate this long. */
export const NON_MISSION_TASK_CAP_MS = 210_000;
/** Approved missions get a larger, still bounded, per-task cap. */
export const MISSION_TASK_CAP_MS = 5 * 60_000;

export interface MissionTaskLike {
  title: string;
  missionId?: string;
  sourceIssueNumber?: number;
}

/** Approved mission = claimed queue task or bridged `[Mission]` issue. */
export function isMissionTask(task: MissionTaskLike): boolean {
  return Boolean(task.missionId) || /^\[mission\]/i.test(task.title.trim());
}

/**
 * Mission-first ordering: approved missions run before issue,
 * self-improve and discovery tasks regardless of ML score (run #17
 * scored mission #50 at 0.21, ordered it last, budget died first).
 * Stable within each partition so ML order still applies inside tiers.
 */
export function orderMissionFirst<T extends MissionTaskLike>(tasks: T[]): T[] {
  // Operator-approved missions run ALL their stages first, then seeded
  // issues, then filler. The old 1-mission:2-seeded interleave meant a
  // 4-stage mission needed multiple days and seeded tasks ate the
  // budget before later stages started (2026-12-31: mission #55
  // deferred, 0/10 shipped). Seeded issues still run after missions
  // in the same run; filler never outranks either.
  const missions = tasks.filter(isMissionTask);
  const seeded = tasks.filter(
    (t) => !isMissionTask(t) && t.sourceIssueNumber !== undefined,
  );
  const filler = tasks.filter(
    (t) => !isMissionTask(t) && t.sourceIssueNumber === undefined,
  );
  return [...missions, ...seeded, ...filler];
}

/**
 * Stage slots for the claimed mission: every remaining stage, leaving
 * only 2 slots for seeded issues (1 on small runs) so a mission can
 * finish in one run instead of 2 stages/day.
 */
export function allocateMissionStageSlots(
  maxCommits: number,
  remainingStages: number,
): number {
  if (remainingStages <= 0 || maxCommits <= 0) return 0;
  const leaveForSeeded = maxCommits >= 5 ? 2 : maxCommits >= 3 ? 1 : 0;
  return Math.max(1, Math.min(remainingStages, maxCommits - leaveForSeeded));
}

/** First stage index not yet verified, walking the contiguous prefix. */
export function nextMissionStageIndex(
  startIndex: number,
  verifiedStageIndexes: number[],
  totalStages: number,
): number {
  const verified = new Set(verifiedStageIndexes);
  let idx = startIndex;
  while (idx < totalStages && verified.has(idx)) idx++;
  return idx;
}

export interface MissionOutcomeDecision {
  status: 'queued' | 'done' | 'failed';
  nextTaskIndex: number;
  note: string;
  executionNote: string;
}

/**
 * Honest mission outcome: verified stage progress is ALWAYS saved
 * (the old code re-queued budget-deferred missions without advancing
 * nextTaskIndex, repeating verified stages forever). Partial verified
 * progress re-queues at the first unverified stage for the next engine
 * run; only zero verified stages parks the mission as failed.
 */
export function missionOutcomeDecision(params: {
  startIndex: number;
  totalStages: number;
  attempted: number;
  planned: number;
  verifiedStageIndexes: number[];
}): MissionOutcomeDecision {
  const nextIndex = nextMissionStageIndex(
    params.startIndex,
    params.verifiedStageIndexes,
    params.totalStages,
  );
  if (nextIndex >= params.totalStages) {
    return {
      status: 'done',
      nextTaskIndex: nextIndex,
      note: 'All mission stages shipped verified slices.',
      executionNote: 'Done: all stages verified.',
    };
  }
  if (params.verifiedStageIndexes.length > 0) {
    return {
      status: 'queued',
      nextTaskIndex: nextIndex,
      note: `Verified progress saved; ${params.totalStages - nextIndex} stage(s) remain.`,
      executionNote: `Progress saved at stage ${nextIndex + 1}/${params.totalStages}; queued for next engine run.`,
    };
  }
  if (params.attempted < params.planned) {
    return {
      status: 'queued',
      nextTaskIndex: params.startIndex,
      note: 'Engine budget deferred mission stages; re-queued.',
      executionNote: 'Deferred by engine budget; queued for next engine run.',
    };
  }
  return {
    status: 'failed',
    nextTaskIndex: params.startIndex,
    note: 'Mission stages attempted but none verified this run.',
    executionNote: 'Failed this run; operator can retry from Mission Control.',
  };
}

/**
 * AI discovery only fills leftover slots with self-improve filler, so
 * it must not burn the task budget: skip it once inspection/seeding
 * already ate more than a quarter of the run (2026-12-31: pre-task
 * phase + first task passed 6.5min, then 6 of 10 tasks deferred).
 */
export function canStartDiscovery(elapsedMs: number, budgetMs: number): boolean {
  return elapsedMs <= Math.floor(budgetMs / 4);
}

/**
 * Core-agent pre-review is advisory; when the provider is down every
 * call burns its full timeout (both calls unavailable 2026-12-31).
 * Circuit-break after the first unavailable result for the run.
 */
export function shouldRunCoreReview(params: {
  enabled: boolean;
  calls: number;
  maxCalls: number;
  hasProvider: boolean;
  canStart: boolean;
  unavailableBefore: boolean;
}): boolean {
  return (
    params.enabled &&
    params.calls < params.maxCalls &&
    params.hasProvider &&
    params.canStart &&
    !params.unavailableBefore
  );
}

/** Reserve held for pending missions: 4min each, at most two-thirds of the run. */
export function missionReserveMs(pendingMissions: number, budgetMs: number): number {
  if (pendingMissions <= 0) return 0;
  return Math.min(
    Math.floor((budgetMs * 2) / 3),
    pendingMissions * MISSION_RESERVE_PER_TASK_MS,
  );
}

/**
 * A non-mission task may only start if it cannot eat the mission
 * reserve; mission tasks themselves only need the minimum slice.
 */
export function canStartWithMissionReserve(
  elapsedMs: number,
  budgetMs: number,
  pendingMissions: number,
  taskIsMission: boolean,
): boolean {
  if (!canStartTask(elapsedMs, budgetMs)) return false;
  if (taskIsMission || pendingMissions <= 0) return true;
  return budgetMs - elapsedMs - missionReserveMs(pendingMissions, budgetMs) >= MIN_TASK_BUDGET_MS;
}

/**
 * Cap failing tasks: the repair retry only runs while the task is
 * inside its time cap and enough run budget remains, so one slow
 * failing task cannot consume the whole run (run #17 task 1).
 */
export const REPAIR_MIN_RUN_REMAINING_MS = 150_000;

export interface RepairRetryDecision {
  retry: boolean;
  /** Why: 'ok', the task itself ate its cap, or the run budget is nearly gone. */
  reason: 'ok' | 'task-cap' | 'run-budget';
  capMs: number;
  runRemainingMs: number;
  /** Honest, ready-to-report explanation; empty when retry is allowed. */
  message: string;
}

/**
 * Repair-retry decision with the real reason. Reports kept saying
 * "task already used 01:33 (cap 03:30)" as if the cap fired, when the
 * task was inside its cap and the RUN budget was what ran out
 * (#41 on 2027-01-01, #45 on 2027-01-02) — misleading diagnosis that
 * hides the actual fix (run budget / task ordering).
 */
export function repairRetryDecision(params: {
  taskElapsedMs: number;
  runElapsedMs: number;
  budgetMs: number;
  taskIsMission: boolean;
}): RepairRetryDecision {
  const capMs = params.taskIsMission
    ? MISSION_TASK_CAP_MS
    : NON_MISSION_TASK_CAP_MS;
  const runRemainingMs = params.budgetMs - params.runElapsedMs;
  if (params.taskElapsedMs > capMs) {
    return {
      retry: false,
      reason: 'task-cap',
      capMs,
      runRemainingMs,
      message:
        `Repair retry denied (task cap): patch work already used ` +
        `${formatElapsed(params.taskElapsedMs)} (cap ${formatElapsed(capMs)}); ` +
        'deferring instead of eating the run budget.',
    };
  }
  if (runRemainingMs < REPAIR_MIN_RUN_REMAINING_MS) {
    return {
      retry: false,
      reason: 'run-budget',
      capMs,
      runRemainingMs,
      message:
        `Repair retry denied (run budget): only ` +
        `${formatElapsed(Math.max(0, runRemainingMs))} of run budget remains ` +
        `(need ${formatElapsed(REPAIR_MIN_RUN_REMAINING_MS)}); task used ` +
        `${formatElapsed(params.taskElapsedMs)}, within its ` +
        `${formatElapsed(capMs)} cap. Deferring to the next engine run.`,
    };
  }
  return { retry: true, reason: 'ok', capMs, runRemainingMs, message: '' };
}

export function shouldRepairRetry(params: {
  taskElapsedMs: number;
  runElapsedMs: number;
  budgetMs: number;
  taskIsMission: boolean;
}): boolean {
  return repairRetryDecision(params).retry;
}

/**
 * In GitHub Actions the workflow already ran `npm test` before the CLI, so
 * re-running the full suite as a baseline inspection only burns minutes.
 * Opt back in with VYNTHERYX_DAILY_BASELINE_TEST=1.
 */
export function shouldSkipBaselineTest(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.CI === 'true' && env.VYNTHERYX_DAILY_BASELINE_TEST !== '1';
}

/**
 * A failed task only counts as a failed test run when verification
 * actually executed during that task and did not pass. Guardrail
 * rejections and provider failures happen before any test runs, and a
 * commit failure after a green verification is not a test failure;
 * counting either produced reports like "Tests Executed: 0 (Passed: 0,
 * Failed: 1)" (2026-12-28).
 */
export function shouldCountTestFailure(counters: {
  executedBefore: number;
  passedBefore: number;
  executedNow: number;
  passedNow: number;
}): boolean {
  return (
    counters.executedNow > counters.executedBefore &&
    counters.passedNow === counters.passedBefore
  );
}

/**
 * Changed plain-JS files that must pass `node --check` before a bot
 * patch can ship. Typecheck only covers the TS workspaces and the
 * test suite only loads imported code, so on 2026-12-28 the bot
 * shipped a truncated, syntactically invalid
 * agents/_shared/duplicate-code-scanner.mjs (3259b08) and closed
 * #51: nothing imported the file, so nothing ever parsed it.
 */
export function syntaxCheckTargets(changedRelPaths: string[]): string[] {
  return changedRelPaths.filter((rel) => /\.(?:mjs|cjs|js)$/.test(rel));
}

/** Read the whole web source tree for the executed visual QA audit. */
export function readWebSourceFiles(repoPath: string): VisualQaFile[] {
  const files: VisualQaFile[] = [];
  const indexHtml = path.join(repoPath, 'apps/web/index.html');
  if (fs.existsSync(indexHtml)) {
    files.push({
      relativePath: 'apps/web/index.html',
      content: fs.readFileSync(indexHtml, 'utf8'),
    });
  }
  const srcDir = path.join(repoPath, 'apps/web/src');
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|css)$/.test(entry.name)) {
        files.push({
          relativePath: path.relative(repoPath, full).replace(/\\/g, '/'),
          content: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(srcDir);
  return files;
}

/**
 * Hash real build outputs after `npm run build`. Empty/missing outputs
 * yield no artifact, so closure is mechanically refused (final-no).
 */
export function collectBuildArtifacts(
  repoPath: string,
): BuildArtifactEvidence[] {
  const candidates = [
    'apps/web/dist/index.html',
    'apps/api/dist/index.js',
    'packages/shared/dist/index.js',
  ];
  const out: BuildArtifactEvidence[] = [];
  for (const rel of candidates) {
    const full = path.join(repoPath, rel);
    if (!fs.existsSync(full)) continue;
    const buf = fs.readFileSync(full);
    if (buf.length === 0) continue;
    out.push({
      path: rel,
      bytes: buf.length,
      sha256: createHash('sha256').update(buf).digest('hex'),
    });
  }
  return out;
}

/**
 * Executes an npm subcommand safely across Windows and POSIX without hitting
 * Windows Node 20+/24 CVE-2024-27980 `spawn EINVAL` on `.cmd` batch wrappers.
 */
export async function runNpmCommand(
  args: string[],
  cwd: string,
  timeout = 90000,
): Promise<{ stdout: string; stderr: string }> {
  const bundledNpmCli = path.join(
    path.dirname(process.execPath),
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js',
  );
  const opts = { cwd, timeout, maxBuffer: 10 * 1024 * 1024, env: buildChildEnv() };
  try {
    if (fs.existsSync(bundledNpmCli)) {
      return await execFileAsync(process.execPath, [bundledNpmCli, ...args], opts);
    }
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    return await execFileAsync(npmCmd, args, {
      ...opts,
      shell: process.platform === 'win32',
    });
  } catch (err) {
    // execFile's message only carries npm's lifecycle tail; the actual
    // failing test names live in stdout. Surface a tail of both so daily
    // reports (and the repair retry) can see what really failed.
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const tail = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim().slice(-3000);
    throw new Error(
      `Command failed: npm ${args.join(' ')}${tail ? `\n${tail}` : ''}`,
      { cause: err },
    );
  }
}

export interface ProposedImprovement {
  repoFullName: string;
  title: string;
  category: IssueCategory;
  priority: 'critical' | 'high' | 'medium' | 'low';
  assignedAgent: string;
  problem: string;
  expectedBehavior: string;
  acceptanceCriteria: string[];
  targetFiles: string[];
  /** Set when seeded from an existing open GitHub issue. */
  sourceIssueNumber?: number;
  sourceIssueUrl?: string | null;
  /** Set when claimed from an operator-approved Mission Control mission. */
  missionId?: string;
  missionTaskIndex?: number;
}

export interface ProposedPatch {
  commitTitle: string;
  rationale: string;
  files: Array<{
    relativePath: string;
    content: string;
  }>;
}

export function isSubstantiveChange(oldContent: string, newContent: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return norm(oldContent) !== norm(newContent) && newContent.trim().length > 0;
}

/**
 * In GitHub Actions the runner filesystem is discarded, so a report that is
 * only written locally is lost. Commit it there (or when explicitly opted
 * in); local/server runs keep the report on disk unless opted in.
 */
export function shouldCommitDailyReport(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env.GITHUB_ACTIONS === 'true' ||
    env.VYNTHERYX_COMMIT_DAILY_REPORT === '1' ||
    env.VYNTHERYX_COMMIT_DAILY_REPORT === 'true' ||
    env.VYNTRIX_COMMIT_DAILY_REPORT === '1' ||
    env.VYNTRIX_COMMIT_DAILY_REPORT === 'true'
  );
}

/**
 * A daily run must not report success when nothing shipped. Returns the
 * process exit code the CLI should use, with a human-readable reason.
 */
export function dailyRunOutcome(params: {
  providerConfigured: boolean;
  globalError?: string | null;
  reportStatus: DailyEngineeringReportDTO['status'];
  commitsVerified: number;
  reportCommitted: boolean;
}): { exitCode: number; reason: string } {
  if (!params.providerConfigured) {
    return {
      exitCode: 1,
      reason:
        'No AI provider key configured (set GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY); nothing was synthesised or shipped.',
    };
  }
  if (params.reportCommitted) {
    // The report landed on GitHub, so the run shipped an honest trace even
    // if discovery/analysis partially failed (e.g. provider rate limits).
    // Fail loudly only when nothing at all shipped.
    return {
      exitCode: 0,
      reason:
        params.reportStatus === 'failed' || params.globalError
          ? 'Daily report committed to GitHub; failures are recorded in the report for follow-up.'
          : 'Daily report committed to GitHub.',
    };
  }
  if (params.reportStatus === 'failed') {
    return {
      exitCode: 1,
      reason: 'Daily engineering workflow failed; see failed operations in the report.',
    };
  }
  if (params.commitsVerified === 0 && !params.reportCommitted) {
    return {
      exitCode: 1,
      reason:
        'Daily run shipped nothing: zero verified commits and the daily report was not committed. Check provider key, GITHUB_TOKEN permissions, and failed operations above.',
    };
  }
  if (params.globalError && params.commitsVerified === 0) {
    return {
      exitCode: 1,
      reason: `Global discovery failed (${params.globalError}) and no verified commits shipped.`,
    };
  }
  return {
    exitCode: 0,
    reason: `${params.commitsVerified} verified commit(s) shipped.`,
  };
}

