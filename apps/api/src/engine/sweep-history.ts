import fs from 'node:fs';
import path from 'node:path';
import type { AgentSweepResult } from './all-agents.js';

/**
 * Sweep history: every all-25 sweep is appended as one JSONL row so
 * capability is measured over time, not from a single run. Render's
 * disk resets, so rows also survive via the daily GitHub Actions run
 * committing reports/ — either way the trend computation only ever
 * reads rows that actually exist; absent history is reported as
 * absent, never backfilled with invented runs.
 */
export const SWEEP_HISTORY_MAX_ROWS = 500;

export interface SweepHistoryRow {
  at: string;
  clean: string;
  agents: Array<{
    slug: string;
    ok: boolean;
    latencyMs: number;
    fixApplied: number;
    fixRefused: number;
    fixVerified: boolean | null;
  }>;
}

export interface AgentTrend {
  slug: string;
  runs: number;
  cleanRate: number;
  /** ok in the latest run but failing in >= half of the previous runs, or vice versa. */
  regressed: boolean;
  recovered: boolean;
  avgLatencyMs: number;
  totalFixApplied: number;
  totalFixRefused: number;
}

export function sweepHistoryPath(reportsDir: string): string {
  return path.join(reportsDir, 'agent-sweep-history.jsonl');
}

export function recordSweep(
  reportsDir: string,
  sweep: AgentSweepResult[],
  nowMs = Date.now(),
): SweepHistoryRow {
  const row: SweepHistoryRow = {
    at: new Date(nowMs).toISOString(),
    clean: `${sweep.filter((r) => r.ok).length}/${sweep.length}`,
    agents: sweep.map((r) => ({
      slug: r.slug,
      ok: r.ok,
      latencyMs: Math.round(r.latencyMs),
      fixApplied: r.fixApplied ?? 0,
      fixRefused: r.fixRefused ?? 0,
      fixVerified: r.fixVerified ?? null,
    })),
  };
  fs.mkdirSync(reportsDir, { recursive: true });
  const file = sweepHistoryPath(reportsDir);
  const existing = readSweepHistory(reportsDir);
  const rows = [...existing, row].slice(-SWEEP_HISTORY_MAX_ROWS);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return row;
}

export function readSweepHistory(reportsDir: string): SweepHistoryRow[] {
  try {
    return fs.readFileSync(sweepHistoryPath(reportsDir), 'utf8')
      .split('\n')
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          const row = JSON.parse(l) as SweepHistoryRow;
          return Array.isArray(row.agents) ? [row] : [];
        } catch {
          return []; // malformed row: skipped, not counted
        }
      });
  } catch {
    return [];
  }
}

/**
 * Per-agent trend over recorded runs. Regression = latest run failed
 * after the agent was clean in all previous runs (min 2 previous);
 * recovery = latest clean after failing in all previous runs.
 * Fewer than 3 runs total: no regression/recovery claim is made.
 */
export function sweepTrends(rows: SweepHistoryRow[]): AgentTrend[] {
  const bySlug = new Map<string, Array<{ ok: boolean; latencyMs: number; fixApplied: number; fixRefused: number }>>();
  for (const row of rows) {
    for (const a of row.agents) {
      const list = bySlug.get(a.slug) ?? [];
      list.push(a);
      bySlug.set(a.slug, list);
    }
  }
  return [...bySlug.entries()].map(([slug, runs]) => {
    const latest = runs[runs.length - 1];
    const previous = runs.slice(0, -1);
    const enough = previous.length >= 2;
    return {
      slug,
      runs: runs.length,
      cleanRate: runs.length ? runs.filter((r) => r.ok).length / runs.length : 0,
      regressed: enough && !latest.ok && previous.every((r) => r.ok),
      recovered: enough && latest.ok && previous.every((r) => !r.ok),
      avgLatencyMs: runs.length
        ? Math.round(runs.reduce((a, r) => a + r.latencyMs, 0) / runs.length)
        : 0,
      totalFixApplied: runs.reduce((a, r) => a + r.fixApplied, 0),
      totalFixRefused: runs.reduce((a, r) => a + r.fixRefused, 0),
    };
  }).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function sweepHistorySummary(reportsDir: string): {
  runs: number;
  lastClean: string | null;
  regressed: string[];
  recovered: string[];
  trends: AgentTrend[];
} {
  const rows = readSweepHistory(reportsDir);
  const trends = sweepTrends(rows);
  return {
    runs: rows.length,
    lastClean: rows.length ? rows[rows.length - 1].clean : null,
    regressed: trends.filter((t) => t.regressed).map((t) => t.slug),
    recovered: trends.filter((t) => t.recovered).map((t) => t.slug),
    trends,
  };
}
