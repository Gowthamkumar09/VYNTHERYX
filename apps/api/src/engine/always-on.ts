import fs from 'node:fs';
import path from 'node:path';
import { runAllAgents } from './all-agents.js';
import { runIssueScout } from './issue-scout.js';
import { recordSweep, sweepHistorySummary } from './sweep-history.js';

/**
 * Always-on loop (honest free-tier version).
 *
 * Continuous work without burning free quotas:
 * - Issue Scout refresh every 30 min (1 GitHub Search API call).
 * - All-25 agent sweep every 6 h (deterministic, zero LLM tokens).
 * - Heartbeat file updated every tick so "is it alive?" is checkable.
 *
 * Honest limit: this loop runs while the host process is awake.
 * On free Render the process sleeps when idle (keep-awake ping +
 * GitHub Actions daily cron remain the outer engine); on any 24/7
 * host with VYNTHERYX_SCHEDULER=1 it never stops. No fake 24/7 claim.
 */
export const SCOUT_INTERVAL_MS = 30 * 60_000;
export const SWEEP_INTERVAL_MS = 6 * 60 * 60_000;

export function shouldRun(lastMs: number, nowMs: number, intervalMs: number): boolean {
  return lastMs <= 0 || nowMs - lastMs >= intervalMs;
}

export interface AlwaysOnState {
  heartbeatAt: string;
  lastScoutAt: string | null;
  lastSweepAt: string | null;
  sweepClean: string | null;
  scoutIssues: number | null;
  lastError: string | null;
  /** Recorded sweep runs in agent-sweep-history.jsonl (measured, not assumed). */
  sweepRuns?: number;
  sweepRegressed?: string[];
  sweepRecovered?: string[];
}

export function alwaysOnPath(reportsDir: string): string {
  return path.join(reportsDir, 'always-on.json');
}

export function loadAlwaysOnState(reportsDir: string): AlwaysOnState {
  try {
    return JSON.parse(fs.readFileSync(alwaysOnPath(reportsDir), 'utf8')) as AlwaysOnState;
  } catch {
    return {
      heartbeatAt: '', lastScoutAt: null, lastSweepAt: null,
      sweepClean: null, scoutIssues: null, lastError: null,
    };
  }
}

let running = false;

/** One always-on tick. Never throws; overlap-safe. */
export async function alwaysOnTick(
  rootDir: string,
  reportsDir: string,
  githubToken?: string,
  nowMs = Date.now(),
): Promise<AlwaysOnState> {
  const state = loadAlwaysOnState(reportsDir);
  state.heartbeatAt = new Date(nowMs).toISOString();
  if (running) return state;
  running = true;
  try {
    const lastScout = state.lastScoutAt ? Date.parse(state.lastScoutAt) : 0;
    if (shouldRun(lastScout, nowMs, SCOUT_INTERVAL_MS)) {
      const scout = await runIssueScout(reportsDir, fetch, githubToken);
      state.lastScoutAt = new Date(nowMs).toISOString();
      state.scoutIssues = scout.issues.length;
      state.lastError = scout.error;
    }
    const lastSweep = state.lastSweepAt ? Date.parse(state.lastSweepAt) : 0;
    if (shouldRun(lastSweep, nowMs, SWEEP_INTERVAL_MS)) {
      const sweep = await runAllAgents(rootDir, {});
      state.lastSweepAt = new Date(nowMs).toISOString();
      state.sweepClean = `${sweep.filter((r) => r.ok).length}/${sweep.length}`;
      recordSweep(reportsDir, sweep, nowMs);
      const summary = sweepHistorySummary(reportsDir);
      state.sweepRuns = summary.runs;
      state.sweepRegressed = summary.regressed;
      state.sweepRecovered = summary.recovered;
    }
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
  } finally {
    running = false;
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(alwaysOnPath(reportsDir), JSON.stringify(state, null, 2));
  }
  return state;
}
