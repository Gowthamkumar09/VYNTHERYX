/**
 * Persisted (repo-committed) stats for the public view.
 *
 * Render free tier disk is ephemeral: SQLite counters reset on every
 * restart/redeploy, so the public site showed empty counters, no
 * reports and a false "no provider" state. The truth that survives is
 * what is committed in the repo: reports/daily/*.md, applications/*,
 * the README generated-repos table and reports/ml attempts. Read those
 * from disk and label them as persisted history, never as live counts.
 *
 * Slice D: the daily reports are also parsed for real per-day totals
 * (issues/tests/commits across that day's appended run sections) and
 * real per-agent sweep ok/fail counters (the ✅/⚠️ lines each all-25
 * sweep writes into the report). reports/agent-sweep-history.jsonl
 * rows newer than the latest committed daily report are folded in;
 * older rows are already represented by the daily reports, so counting
 * both would double-count the same sweep. Nothing is invented: a
 * missing file or field stays absent/zero and is labelled by source.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseGeneratedRepos } from './generated-repos-readme.js';
import { readSweepHistory } from './sweep-history.js';

export interface PersistedDailyReport {
  date: string;
  /** Repo-relative path, e.g. reports/daily/2026-12-31.md */
  path: string;
  /** Appended "## Run ..." sections in that day's file. */
  runs: number;
  latestRunAt: string | null;
  issuesDiscovered: number;
  issuesCreated: number;
  testsPassed: number;
  testsFailed: number;
  commitsCreated: number;
  commitsPushed: number;
  commitsVerified: number;
  /** Daily commit target from the latest run section (null if absent). */
  targetCommits: number | null;
  /** Latest run's verified/target, for the daily tracker card. */
  latestCommitsVerified: number | null;
  latestCommitsCreated: number | null;
  latestCommitsPushed: number | null;
  /** Latest all-25 sweep result in this file, e.g. 25/25. */
  sweepClean: number | null;
  sweepTotal: number | null;
  source: 'reports/daily';
}

export interface PersistedAgentSweep {
  slug: string;
  /** Manifest name, matching the workforce card name when known. */
  name: string;
  ok: number;
  fail: number;
  runs: number;
  avgLatencyMs: number;
  lastDate: string | null;
  source: string;
}

export interface PersistedStats {
  dailyReportDays: number;
  latestDailyReportDate: string | null;
  applicationsOnDisk: number;
  generatedReposPublished: number;
  mlAttemptsLogged: number;
  /** Newest first. */
  dailyReports: PersistedDailyReport[];
  latestDailyReport: PersistedDailyReport | null;
  totalIssuesDiscovered: number;
  totalTestsPassed: number;
  totalTestsFailed: number;
  totalCommitsVerified: number;
  /** Per-agent sweep counters from committed reports (+ newer jsonl). */
  agentSweep: PersistedAgentSweep[];
  sweepRuns: number;
  sweepSource: string;
  note: string;
}

function countDirs(dir: string): number {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

function sumMatches(text: string, re: RegExp): number {
  let total = 0;
  for (const m of text.matchAll(re)) total += Number(m[1]) || 0;
  return total;
}

const ISSUES_DISCOVERED = /\*\*Issues Discovered:\*\*\s*(\d+)/g;
const ISSUES_CREATED = /\*\*Issues Created:\*\*\s*(\d+)/g;
const TESTS_PASSED = /\*\*Passed:\*\*\s*(\d+)/g;
const TESTS_FAILED = /\*\*Failed:\*\*\s*(\d+)/g;
const COMMIT_TARGET =
  /\*\*Daily Commit Target:\*\*\s*(\d+)\s*·\s*\*\*Created:\*\*\s*(\d+)\s*·\s*\*\*Pushed:\*\*\s*(\d+)\s*·\s*\*\*Verified on GitHub:\*\*\s*(\d+)/g;
const SWEEP_LINE = /^- (✅|⚠️|❌) \*\*([a-z0-9-]+)\*\* \((\d+)ms,/gm;
const SWEEP_SUMMARY =
  /agents invoked on real repo data:\s*(\d+)\/(\d+) completed clean/g;

export function parseDailyReport(
  date: string,
  text: string,
): PersistedDailyReport {
  const runAts = [...text.matchAll(/^## Run (\S+)/gm)].map((m) => m[1]);
  let commitsCreated = 0;
  let commitsPushed = 0;
  let commitsVerified = 0;
  let targetCommits: number | null = null;
  let latestCommitsVerified: number | null = null;
  let latestCommitsCreated: number | null = null;
  let latestCommitsPushed: number | null = null;
  for (const m of text.matchAll(COMMIT_TARGET)) {
    targetCommits = Number(m[1]);
    latestCommitsCreated = Number(m[2]);
    latestCommitsPushed = Number(m[3]);
    latestCommitsVerified = Number(m[4]);
    commitsCreated += Number(m[2]);
    commitsPushed += Number(m[3]);
    commitsVerified += Number(m[4]);
  }
  let sweepClean: number | null = null;
  let sweepTotal: number | null = null;
  for (const m of text.matchAll(SWEEP_SUMMARY)) {
    sweepClean = Number(m[1]);
    sweepTotal = Number(m[2]);
  }
  return {
    date,
    path: `reports/daily/${date}.md`,
    runs: runAts.length,
    latestRunAt: runAts.length ? runAts[runAts.length - 1] : null,
    issuesDiscovered: sumMatches(text, ISSUES_DISCOVERED),
    issuesCreated: sumMatches(text, ISSUES_CREATED),
    testsPassed: sumMatches(text, TESTS_PASSED),
    testsFailed: sumMatches(text, TESTS_FAILED),
    commitsCreated,
    commitsPushed,
    commitsVerified,
    targetCommits,
    latestCommitsVerified,
    latestCommitsCreated,
    latestCommitsPushed,
    sweepClean,
    sweepTotal,
    source: 'reports/daily',
  };
}

function agentNames(rootDir: string): Map<string, string> {
  const names = new Map<string, string>();
  try {
    for (const entry of fs.readdirSync(path.join(rootDir, 'agents'), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      try {
        const manifest = JSON.parse(
          fs.readFileSync(
            path.join(rootDir, 'agents', entry.name, 'manifest.json'),
            'utf8',
          ),
        ) as { slug?: string; name?: string };
        if (manifest.slug && manifest.name) {
          names.set(manifest.slug, manifest.name);
        }
      } catch {
        // No manifest: quarantined/stray folder, not a registered agent.
      }
    }
  } catch {
    // No agents dir (tests): names fall back to slugs.
  }
  return names;
}

interface SweepAccum {
  ok: number;
  fail: number;
  latencyTotal: number;
  lastDate: string | null;
}

export function persistedStats(rootDir: string): PersistedStats {
  const dailyDir = path.join(rootDir, 'reports', 'daily');
  let reportFiles: string[] = [];
  try {
    reportFiles = fs
      .readdirSync(dailyDir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .sort();
  } catch {
    reportFiles = [];
  }

  const dailyReports: PersistedDailyReport[] = [];
  const sweep = new Map<string, SweepAccum>();
  let sweepRuns = 0;
  const addSweep = (
    slug: string,
    ok: boolean,
    latencyMs: number,
    date: string,
  ) => {
    const acc = sweep.get(slug) ?? {
      ok: 0,
      fail: 0,
      latencyTotal: 0,
      lastDate: null,
    };
    if (ok) acc.ok += 1;
    else acc.fail += 1;
    acc.latencyTotal += Math.max(0, latencyMs);
    if (!acc.lastDate || date > acc.lastDate) acc.lastDate = date;
    sweep.set(slug, acc);
  };

  for (const file of reportFiles) {
    const date = file.replace('.md', '');
    let text = '';
    try {
      text = fs.readFileSync(path.join(dailyDir, file), 'utf8');
    } catch {
      continue;
    }
    dailyReports.push(parseDailyReport(date, text));
    const lines = [...text.matchAll(SWEEP_LINE)];
    if (lines.length) {
      // One sweep writes one line per agent; count distinct run
      // sections carrying sweep lines as sweep runs for labelling.
      sweepRuns += [...text.matchAll(SWEEP_SUMMARY)].length || 1;
      for (const m of lines) {
        addSweep(m[2], m[1] === '✅', Number(m[3]) || 0, date);
      }
    }
  }

  // Fold in sweep-history.jsonl rows that post-date the latest
  // committed daily report (live sweeps since the last daily commit).
  // Older rows duplicate sweeps already counted from the reports.
  const latestDate = reportFiles.length
    ? reportFiles[reportFiles.length - 1].replace('.md', '')
    : null;
  let jsonlRuns = 0;
  for (const row of readSweepHistory(path.join(rootDir, 'reports'))) {
    const rowDate = String(row.at || '').slice(0, 10);
    if (latestDate && rowDate <= latestDate) continue;
    jsonlRuns += 1;
    for (const a of row.agents) {
      addSweep(a.slug, Boolean(a.ok), Number(a.latencyMs) || 0, rowDate);
    }
  }
  sweepRuns += jsonlRuns;

  const names = agentNames(rootDir);
  const agentSweep: PersistedAgentSweep[] = [...sweep.entries()]
    .map(([slug, acc]) => {
      const runs = acc.ok + acc.fail;
      return {
        slug,
        name: names.get(slug) ?? slug,
        ok: acc.ok,
        fail: acc.fail,
        runs,
        avgLatencyMs: runs ? Math.round(acc.latencyTotal / runs) : 0,
        lastDate: acc.lastDate,
        source:
          jsonlRuns > 0
            ? 'reports/daily sweep lines + newer reports/agent-sweep-history.jsonl rows'
            : 'reports/daily sweep lines',
      };
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));

  let generatedReposPublished = 0;
  try {
    generatedReposPublished = parseGeneratedRepos(
      fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8'),
    ).length;
  } catch {
    generatedReposPublished = 0;
  }
  let mlAttemptsLogged = 0;
  try {
    mlAttemptsLogged = fs
      .readFileSync(
        path.join(rootDir, 'reports', 'ml', 'patch-attempts.jsonl'),
        'utf8',
      )
      .split('\n')
      .filter((l) => l.trim()).length;
  } catch {
    mlAttemptsLogged = 0;
  }

  const newestFirst = [...dailyReports].reverse();
  return {
    dailyReportDays: reportFiles.length,
    latestDailyReportDate: latestDate,
    applicationsOnDisk: countDirs(path.join(rootDir, 'applications')),
    generatedReposPublished,
    mlAttemptsLogged,
    dailyReports: newestFirst,
    latestDailyReport: newestFirst[0] ?? null,
    totalIssuesDiscovered: dailyReports.reduce(
      (a, r) => a + r.issuesDiscovered,
      0,
    ),
    totalTestsPassed: dailyReports.reduce((a, r) => a + r.testsPassed, 0),
    totalTestsFailed: dailyReports.reduce((a, r) => a + r.testsFailed, 0),
    totalCommitsVerified: dailyReports.reduce(
      (a, r) => a + r.commitsVerified,
      0,
    ),
    agentSweep,
    sweepRuns,
    sweepSource:
      agentSweep.length > 0
        ? agentSweep[0].source
        : 'No committed sweep lines yet (reports/daily has no all-25 sweep section).',
    note:
      'Persisted history committed in the repo (reports/, applications/, README table). ' +
      'Live DB counters reset when the free host restarts; zeros there mean "reset", not "nothing ever happened".',
  };
}
