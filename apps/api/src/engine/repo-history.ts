/**
 * Repo-backed rehydration for Execution History, Observability and
 * Memory Vault.
 *
 * Render free tier disk is ephemeral: SQLite + in-memory traces reset
 * on every restart, so History showed "No reports generated yet",
 * Observability showed empty JSON and Memory Vault was empty — while
 * the real history was committed in the repo all along
 * (reports/daily/*.md, reports/memory/failures.jsonl,
 * reports/ml/patch-attempts.jsonl, docs/*.md).
 *
 * Everything here is parsed from those committed files at request
 * time and labelled with its source path. Nothing is invented: a
 * missing file yields an honest empty result, never sample data.
 * Live DB rows (when present) stay separate and are merged by the
 * routes, labelled as live.
 */
import fs from 'node:fs';
import path from 'node:path';
import { persistedStats } from './persisted-stats.js';
import { sweepHistorySummary } from './sweep-history.js';

export interface PersistedReport {
  id: string;
  workspaceId: string;
  title: string;
  reportType: 'daily_autonomous';
  markdown: string;
  metrics: Record<string, unknown>;
  filePath: string;
  createdAt: string;
}

export interface PersistedEvent {
  id: string;
  workspaceId: string;
  sourceType: 'scheduler';
  sourceId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface RepoMemoryNode {
  id: string;
  workspaceId: string;
  kind: 'insight' | 'fact' | 'decision' | 'procedure' | 'reference';
  title: string;
  content: string;
  tags: string[];
  importance: number;
  source: string;
  embeddingModel: null;
  createdAt: string;
  updatedAt: string;
  persisted: true;
}

const MAX_MARKDOWN_CHARS = 24_000;

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readJsonl(file: string): Array<Record<string, unknown>> {
  const text = readText(file);
  if (!text) return [];
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as unknown;
      if (row && typeof row === 'object') {
        rows.push(row as Record<string, unknown>);
      }
    } catch {
      // Malformed row: skipped, never counted.
    }
  }
  return rows;
}

interface DailyReportFile {
  date: string;
  relPath: string;
  text: string;
}

/** Committed daily reports, newest first. reports/daily/ wins over the
 *  older reports/daily-engineering-<date>.md copy of the same day. */
export function listDailyReportFiles(rootDir: string): DailyReportFile[] {
  const byDate = new Map<string, DailyReportFile>();
  const reportsDir = path.join(rootDir, 'reports');
  const add = (dir: string, pattern: RegExp, relPrefix: string) => {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const match = name.match(pattern);
      if (!match) continue;
      const date = match[1];
      if (byDate.has(date)) continue;
      const text = readText(path.join(dir, name));
      if (text === null) continue;
      byDate.set(date, { date, relPath: `${relPrefix}/${name}`, text });
    }
  };
  add(path.join(reportsDir, 'daily'), /^(\d{4}-\d{2}-\d{2})\.md$/, 'reports/daily');
  add(reportsDir, /^daily-engineering-(\d{4}-\d{2}-\d{2})\.md$/, 'reports');
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function lastMatch(text: string, pattern: RegExp): RegExpMatchArray | null {
  let found: RegExpMatchArray | null = null;
  for (const m of text.matchAll(pattern)) found = m;
  return found;
}

function num(value: string | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Parse the headline metrics of the latest run section in a report. */
export function parseDailyReportMetrics(text: string): Record<string, unknown> {
  const run = lastMatch(text, /^## Run (\S+) · trigger `([^`]+)`/gm);
  const issues = lastMatch(
    text,
    /\*\*Issues Discovered:\*\* (\d+) · \*\*Issues Created:\*\* (\d+)/g,
  );
  const tests = lastMatch(
    text,
    /\*\*Tests Executed:\*\* (\d+) \(\*\*Passed:\*\* (\d+), \*\*Failed:\*\* (\d+)\)/g,
  );
  const commits = lastMatch(
    text,
    /\*\*Created:\*\* (\d+) · \*\*Pushed:\*\* (\d+) · \*\*Verified on GitHub:\*\* (\d+)/g,
  );
  const sweep = lastMatch(
    text,
    /All \d+ agents invoked on real repo data: (\d+)\/(\d+) completed clean/g,
  );
  const sweepFixes = lastMatch(
    text,
    /Fix proposals this sweep: (\d+) applied, (\d+) honestly refused, (\d+)\/(\d+) agents verified/g,
  );
  return {
    lastRunAt: run?.[1] ?? null,
    trigger: run?.[2] ?? null,
    runSections: Math.max(1, [...text.matchAll(/^## Run /gm)].length),
    issuesDiscovered: num(issues?.[1]),
    issuesCreated: num(issues?.[2]),
    testsExecuted: num(tests?.[1]),
    testsPassed: num(tests?.[2]),
    testsFailed: num(tests?.[3]),
    commitsCreated: num(commits?.[1]),
    commitsPushed: num(commits?.[2]),
    commitsVerified: num(commits?.[3]),
    sweepClean: sweep ? `${sweep[1]}/${sweep[2]}` : null,
    sweepFixApplied: num(sweepFixes?.[1]),
    sweepFixRefused: num(sweepFixes?.[2]),
    sweepAgentsVerified: num(sweepFixes?.[3]),
  };
}

/** Execution History reports rehydrated from committed daily reports. */
export function persistedReports(
  rootDir: string,
  workspaceId: string,
  limit = 30,
): PersistedReport[] {
  return listDailyReportFiles(rootDir)
    .slice(0, Math.max(0, limit))
    .map((file) => {
      const metrics = parseDailyReportMetrics(file.text);
      const heading = file.text.match(/^# (.+)$/m)?.[1]?.trim();
      const truncated = file.text.length > MAX_MARKDOWN_CHARS;
      return {
        id: `repo-report-${file.date}`,
        workspaceId,
        title: heading || `Daily Engineering Report — ${file.date}`,
        reportType: 'daily_autonomous' as const,
        markdown:
          file.text.slice(0, MAX_MARKDOWN_CHARS) +
          (truncated
            ? `\n\n_Truncated for display; full report committed at \`${file.relPath}\`._`
            : ''),
        metrics: { ...metrics, persisted: true, source: `repo:${file.relPath}` },
        filePath: file.relPath,
        createdAt:
          typeof metrics.lastRunAt === 'string'
            ? metrics.lastRunAt
            : `${file.date}T00:00:00.000Z`,
      };
    });
}

/** One honest event per committed daily report, for the History log
 *  when the live DB event log was wiped by a host restart. */
export function persistedReportEvents(
  rootDir: string,
  workspaceId: string,
  limit = 30,
): PersistedEvent[] {
  return persistedReports(rootDir, workspaceId, limit).map((report) => ({
    id: `repo-event-${report.id}`,
    workspaceId,
    sourceType: 'scheduler' as const,
    sourceId: report.filePath,
    eventType: 'daily_report.persisted',
    payload: {
      persisted: true,
      source: `repo:${report.filePath}`,
      title: report.title,
      sweepClean: report.metrics.sweepClean ?? null,
      testsPassed: report.metrics.testsPassed ?? null,
      commitsVerified: report.metrics.commitsVerified ?? null,
    },
    createdAt: report.createdAt,
  }));
}

export interface AgentSweepStat {
  slug: string;
  runs: number;
  cleanRuns: number;
  cleanRate: number;
  avgLatencyMs: number;
  totalFixApplied: number;
  totalFixRefused: number;
  verifiedRuns: number;
  lastOk: boolean;
  lastDate: string;
}

/** Per-agent sweep stats parsed from the agent lines committed inside
 *  daily reports (the sweep JSONL itself is not committed). */
export function agentSweepStatsFromReports(
  files: DailyReportFile[],
): AgentSweepStat[] {
  const bySlug = new Map<
    string,
    { runs: number; clean: number; latency: number; applied: number; refused: number; verified: number; lastOk: boolean; lastDate: string }
  >();
  // Oldest first so lastOk/lastDate end up being the most recent run.
  for (const file of [...files].reverse()) {
    for (const line of file.text.split('\n')) {
      const head = line.match(/^- (✅|❌) \*\*([a-z0-9-]+)\*\* \((\d+)ms,/);
      if (!head) continue;
      const fix = line.match(
        /\| fix: (\d+) applied, (\d+) refused, verified=(true|false|null)/,
      );
      const slug = head[2];
      const entry = bySlug.get(slug) ?? {
        runs: 0, clean: 0, latency: 0, applied: 0, refused: 0,
        verified: 0, lastOk: false, lastDate: file.date,
      };
      entry.runs += 1;
      if (head[1] === '✅') entry.clean += 1;
      entry.latency += Number(head[3]) || 0;
      entry.applied += Number(fix?.[1] ?? 0) || 0;
      entry.refused += Number(fix?.[2] ?? 0) || 0;
      if (fix?.[3] === 'true') entry.verified += 1;
      entry.lastOk = head[1] === '✅';
      entry.lastDate = file.date;
      bySlug.set(slug, entry);
    }
  }
  return [...bySlug.entries()]
    .map(([slug, e]) => ({
      slug,
      runs: e.runs,
      cleanRuns: e.clean,
      cleanRate: e.runs ? Number((e.clean / e.runs).toFixed(3)) : 0,
      avgLatencyMs: e.runs ? Math.round(e.latency / e.runs) : 0,
      totalFixApplied: e.applied,
      totalFixRefused: e.refused,
      verifiedRuns: e.verified,
      lastOk: e.lastOk,
      lastDate: e.lastDate,
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

function countBy(
  rows: Array<Record<string, unknown>>,
  key: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const value = row[key];
    const label =
      value === null || value === undefined ? 'none' : String(value);
    out[label] = (out[label] ?? 0) + 1;
  }
  return out;
}

/**
 * Persisted observability: real sweep/agent/report/ML/failure stats
 * from committed repo files. Survives host restarts; live in-memory
 * traces are reported separately by the route and reset honestly.
 */
export function persistedObservability(rootDir: string) {
  const reportsDir = path.join(rootDir, 'reports');
  const files = listDailyReportFiles(rootDir);
  const agents = agentSweepStatsFromReports(files);
  const sweepDays = files.filter((f) =>
    /All \d+ agents invoked on real repo data:/.test(f.text),
  );
  const latestSweep = sweepDays[0]
    ? parseDailyReportMetrics(sweepDays[0].text)
    : null;
  const mlRows = readJsonl(path.join(reportsDir, 'ml', 'patch-attempts.jsonl'));
  const failureRows = readJsonl(path.join(reportsDir, 'memory', 'failures.jsonl'));
  const totals = { runSections: 0, issuesDiscovered: 0, testsPassed: 0, testsFailed: 0, commitsPushed: 0, commitsVerified: 0 };
  for (const file of files) {
    // Sum every run section, not just the latest, for report totals.
    totals.runSections += Math.max(1, [...file.text.matchAll(/^## Run /gm)].length);
    for (const m of file.text.matchAll(/\*\*Issues Discovered:\*\* (\d+)/g)) {
      totals.issuesDiscovered += Number(m[1]) || 0;
    }
    for (const m of file.text.matchAll(/\*\*Passed:\*\* (\d+), \*\*Failed:\*\* (\d+)\)/g)) {
      totals.testsPassed += Number(m[1]) || 0;
      totals.testsFailed += Number(m[2]) || 0;
    }
    for (const m of file.text.matchAll(/\*\*Pushed:\*\* (\d+) · \*\*Verified on GitHub:\*\* (\d+)/g)) {
      totals.commitsPushed += Number(m[1]) || 0;
      totals.commitsVerified += Number(m[2]) || 0;
    }
  }
  return {
    source:
      'Committed repo history (reports/daily/*.md, reports/ml/patch-attempts.jsonl, ' +
      'reports/memory/failures.jsonl). Survives host restarts; live traces reset.',
    stats: persistedStats(rootDir),
    reports: {
      days: files.length,
      latestDate: files[0]?.date ?? null,
      ...totals,
    },
    sweep: {
      // Sweep JSONL rows recorded on this host / committed by daily runs.
      recordedRuns: sweepHistorySummary(reportsDir).runs,
      reportDaysWithSweep: sweepDays.length,
      latestDate: sweepDays[0]?.date ?? null,
      latestClean:
        typeof latestSweep?.sweepClean === 'string'
          ? latestSweep.sweepClean
          : null,
      latestFixApplied: latestSweep?.sweepFixApplied ?? null,
      latestFixRefused: latestSweep?.sweepFixRefused ?? null,
      latestAgentsVerified: latestSweep?.sweepAgentsVerified ?? null,
      agents,
      totalFixApplied: agents.reduce((a, x) => a + x.totalFixApplied, 0),
      totalFixRefused: agents.reduce((a, x) => a + x.totalFixRefused, 0),
    },
    ml: {
      attempts: mlRows.length,
      byGuardrailOk: countBy(mlRows, 'guardrailOk'),
      byJudgeVerdict: countBy(mlRows, 'judgeVerdict'),
      byProvider: countBy(mlRows, 'providerId'),
      note: 'Patch attempts logged in reports/ml/patch-attempts.jsonl; predictor trains at 200+ labelled rows.',
    },
    failures: {
      count: failureRows.length,
      byStage: countBy(failureRows, 'stage'),
      latest: failureRows.slice(-5).reverse().map((row) => ({
        ts: typeof row.ts === 'string' ? row.ts : null,
        task: typeof row.task === 'string' ? row.task.slice(0, 160) : null,
        stage: typeof row.stage === 'string' ? row.stage : null,
        lesson: typeof row.lesson === 'string' ? row.lesson.slice(0, 240) : null,
      })),
    },
  };
}

/**
 * Memory Vault seed rehydrated from committed repo knowledge:
 * failure lessons (reports/memory/failures.jsonl), the latest daily
 * reports, and docs/*.md headings. Read-only and labelled by source;
 * operator-created DB memories merge on top in the route.
 */
export function repoMemoryNodes(
  rootDir: string,
  workspaceId: string,
  limit = 60,
): RepoMemoryNode[] {
  const nodes: RepoMemoryNode[] = [];
  const failureRows = readJsonl(
    path.join(rootDir, 'reports', 'memory', 'failures.jsonl'),
  );
  // Newest lessons first, deduped by task+stage so repeats do not flood.
  const seen = new Set<string>();
  for (const [index, row] of [...failureRows].reverse().entries()) {
    const task = typeof row.task === 'string' ? row.task : '';
    const lesson = typeof row.lesson === 'string' ? row.lesson : '';
    if (!task || !lesson) continue;
    const stage = typeof row.stage === 'string' ? row.stage : 'unknown';
    const key = `${task}::${stage}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ts = typeof row.ts === 'string' ? row.ts : '1970-01-01T00:00:00.000Z';
    nodes.push({
      id: `repo-failure-${failureRows.length - index}`,
      workspaceId,
      kind: 'insight',
      title: `Failure lesson (${stage}): ${task}`.slice(0, 160),
      content: lesson.slice(0, 2000),
      tags: ['failure-memory', stage],
      importance: 0.8,
      source: 'repo:reports/memory/failures.jsonl',
      embeddingModel: null,
      createdAt: ts,
      updatedAt: ts,
      persisted: true,
    });
    if (nodes.length >= 30) break;
  }

  for (const file of listDailyReportFiles(rootDir).slice(0, 7)) {
    const metrics = parseDailyReportMetrics(file.text);
    const summary = [
      `Daily report ${file.date} (trigger: ${metrics.trigger ?? 'unknown'}).`,
      `Issues discovered ${metrics.issuesDiscovered ?? 'n/a'}, created ${metrics.issuesCreated ?? 'n/a'}.`,
      `Tests passed ${metrics.testsPassed ?? 'n/a'}, failed ${metrics.testsFailed ?? 'n/a'}.`,
      `Commits pushed ${metrics.commitsPushed ?? 'n/a'}, verified on GitHub ${metrics.commitsVerified ?? 'n/a'}.`,
      metrics.sweepClean
        ? `All-agent sweep clean ${metrics.sweepClean}; fix proposals ${metrics.sweepFixApplied ?? 0} applied / ${metrics.sweepFixRefused ?? 0} refused.`
        : 'No all-agent sweep section in this report.',
    ].join(' ');
    nodes.push({
      id: `repo-report-memory-${file.date}`,
      workspaceId,
      kind: 'reference',
      title: `Daily engineering report ${file.date}`,
      content: summary,
      tags: ['daily-report', file.date],
      importance: 0.7,
      source: `repo:${file.relPath}`,
      embeddingModel: null,
      createdAt: `${file.date}T00:00:00.000Z`,
      updatedAt: `${file.date}T00:00:00.000Z`,
      persisted: true,
    });
  }

  const docsDir = path.join(rootDir, 'docs');
  let docNames: string[] = [];
  try {
    docNames = fs.readdirSync(docsDir).filter((f) => f.endsWith('.md')).sort();
  } catch {
    docNames = [];
  }
  for (const name of docNames.slice(0, 12)) {
    const text = readText(path.join(docsDir, name));
    if (!text) continue;
    const heading = text.match(/^# (.+)$/m)?.[1]?.trim() || name;
    const firstPara = text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('<!--'));
    nodes.push({
      id: `repo-doc-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      workspaceId,
      kind: 'reference',
      title: heading.slice(0, 160),
      content: (firstPara || `Committed documentation at docs/${name}.`).slice(0, 1000),
      tags: ['docs', name],
      importance: 0.6,
      source: `repo:docs/${name}`,
      embeddingModel: null,
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
      persisted: true,
    });
  }

  return nodes.slice(0, Math.max(0, limit));
}
