/**
 * Sidebar Slice C repo rehydration.
 *
 * Growth / Scheduler / Global Intelligence kept their useful history
 * only in ephemeral SQLite, so a free-host restart made them look
 * empty while the durable evidence was committed in the repo:
 * applications/<slug>/README.md + LICENSE, reports/daily/*.md and
 * .github/workflows/*.yml. Everything below is parsed from those
 * committed files at request time and labelled with its source.
 * Nothing is invented: missing files yield honest empty/zero states,
 * campaigns/analytics/problems are never fabricated, and operator
 * writes stay operator-locked in the routes.
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
  BugReportDTO,
  GeneratedApplicationDTO,
  GrowthProfileDTO,
} from '@vyntheryx/shared';
import {
  listDailyReportFiles,
  parseDailyReportMetrics,
} from './repo-history.js';

function readText(file: string, cap = 40_000): string {
  try {
    return fs.readFileSync(file, 'utf8').slice(0, cap);
  } catch {
    return '';
  }
}

function exists(file: string): boolean {
  try {
    return fs.existsSync(file);
  } catch {
    return false;
  }
}

function mtimeIso(file: string, fallback: string): string {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return fallback;
  }
}

/** Deterministic README rubric; every point names its evidence. */
export function scoreReadme(readme: string, hasLicense: boolean, hasTests: boolean) {
  const checks: Array<{ ok: boolean; points: number; missing: string }> = [
    { ok: /^#\s+\S/m.test(readme), points: 10, missing: 'Add a clear H1 title.' },
    {
      ok: readme.replace(/^#.*$/m, '').trim().length >= 200,
      points: 15,
      missing: 'Add a real description/overview (200+ chars).',
    },
    {
      ok: /install|setup|getting started|quick ?start/i.test(readme),
      points: 20,
      missing: 'Add install/setup instructions.',
    },
    {
      ok: /usage|example|```/i.test(readme),
      points: 15,
      missing: 'Add a usage example or code block.',
    },
    {
      ok: hasTests || /test/i.test(readme),
      points: 15,
      missing: 'Document how to run tests (and ship tests).',
    },
    { ok: hasLicense, points: 15, missing: 'Add a LICENSE file.' },
    {
      ok: /https?:\/\//.test(readme),
      points: 10,
      missing: 'Link the repo/demo/docs.',
    },
  ];
  return {
    score: checks.reduce((sum, c) => sum + (c.ok ? c.points : 0), 0),
    recommendations: checks.filter((c) => !c.ok).map((c) => c.missing),
  };
}

/**
 * Growth profiles derived from committed application READMEs for apps
 * with no live DB profile. Communities/campaigns/analytics are NOT
 * derived — those need operator runs and stay empty until then.
 */
export function repoGrowthProfiles(
  rootDir: string,
  workspaceId: string,
  apps: GeneratedApplicationDTO[],
  liveApplicationIds: Set<string>,
): GrowthProfileDTO[] {
  const profiles: GrowthProfileDTO[] = [];
  for (const app of apps) {
    if (liveApplicationIds.has(app.id)) continue;
    const dir = path.join(rootDir, 'applications', app.slug);
    const readmePath = path.join(dir, 'README.md');
    const readme = readText(readmePath) || app.readmeMarkdown || '';
    if (!readme && !exists(dir)) continue;
    const hasLicense =
      exists(path.join(dir, 'LICENSE')) ||
      exists(path.join(dir, 'LICENSE.md')) ||
      exists(path.join(dir, 'LICENCE'));
    const hasTests =
      exists(path.join(dir, 'tests')) || exists(path.join(dir, 'test'));
    const { score, recommendations } = scoreReadme(readme, hasLicense, hasTests);
    const topics = [
      ...new Set(
        [app.language, app.category, ...app.techStack]
          .map((t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '-'))
          .filter(Boolean),
      ),
    ].slice(0, 8);
    profiles.push({
      id: `repo-growth-${app.slug}`,
      workspaceId,
      applicationId: app.id,
      applicationName: app.name,
      seoDescription: (app.description || '').slice(0, 300),
      topics,
      readmeScore: score,
      readmeRecommendations: [
        `Repo-derived from applications/${app.slug}/README.md (survives host restart); run Visibility optimization as operator for a live profile.`,
        ...recommendations,
      ],
      targetCommunities: [],
      updatedAt: mtimeIso(readmePath, app.updatedAt),
    });
  }
  return profiles;
}

export function growthPersistenceNote(live: number, repo: number, apps: number) {
  return {
    liveProfiles: live,
    repoProfiles: repo,
    applications: apps,
    source:
      'Repo profiles are derived from committed applications/<slug>/README.md + LICENSE/tests and survive host restarts. Campaigns, assets and analytics are operator-generated live DB rows and reset with the free host; they are never fabricated.',
  };
}

export interface RepoWorkflowSchedule {
  file: string;
  name: string;
  crons: string[];
}

/** Workflow schedules parsed from committed YAML (read-only). */
export function repoWorkflowSchedules(rootDir: string): RepoWorkflowSchedule[] {
  const dir = path.join(rootDir, '.github', 'workflows');
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  } catch {
    return [];
  }
  return names.map((name) => {
    const text = readText(path.join(dir, name));
    const crons = [...text.matchAll(/cron:\s*['"]?([^'"\n]+)['"]?/g)].map((m) =>
      m[1].trim(),
    );
    return {
      file: `.github/workflows/${name}`,
      name: text.match(/^name:\s*(.+)$/m)?.[1]?.trim() || name,
      crons,
    };
  });
}

/** Scheduler history that survives restart: committed daily reports. */
export function repoSchedulerHistory(rootDir: string) {
  const files = listDailyReportFiles(rootDir);
  const workflows = repoWorkflowSchedules(rootDir);
  const cronCounts = new Map<string, number>();
  for (const wf of workflows) {
    for (const cron of wf.crons) {
      cronCounts.set(cron, (cronCounts.get(cron) ?? 0) + 1);
    }
  }
  const duplicateCrons = [...cronCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([cron, count]) => ({ cron, workflows: count }));
  const runs = files.slice(0, 14).map((file) => {
    const metrics = parseDailyReportMetrics(file.text);
    return {
      date: file.date,
      source: `repo:${file.relPath}`,
      trigger: metrics.trigger,
      lastRunAt: metrics.lastRunAt,
      runSections: metrics.runSections,
      issuesDiscovered: metrics.issuesDiscovered,
      testsPassed: metrics.testsPassed,
      testsFailed: metrics.testsFailed,
      commitsVerified: metrics.commitsVerified,
      sweepClean: metrics.sweepClean,
    };
  });
  return {
    persistedReportDays: files.length,
    latestReportDate: files[0]?.date ?? null,
    runs,
    workflows,
    duplicateCrons,
    note:
      'Persisted runs are parsed from committed reports/daily/*.md and workflow crons from .github/workflows/*.yml; both survive host restarts. Live jobs/runs are SQLite rows and reset. Duplicate crons need the owner workflow paste (connector cannot push workflow files).',
  };
}

/** Global Intelligence history from committed reports + built apps. */
export function repoGlobalHistory(rootDir: string, builtApplications: number) {
  const files = listDailyReportFiles(rootDir);
  let issuesDiscovered = 0;
  let issuesCreated = 0;
  let runSections = 0;
  for (const file of files) {
    runSections += Math.max(1, [...file.text.matchAll(/^## Run /gm)].length);
    for (const m of file.text.matchAll(/\*\*Issues Discovered:\*\* (\d+)/g)) {
      issuesDiscovered += Number(m[1]) || 0;
    }
    for (const m of file.text.matchAll(/\*\*Issues Created:\*\* (\d+)/g)) {
      issuesCreated += Number(m[1]) || 0;
    }
  }
  return {
    persistedReportDays: files.length,
    latestReportDate: files[0]?.date ?? null,
    reportRunSections: runSections,
    issuesDiscoveredInReports: issuesDiscovered,
    issuesCreatedInReports: issuesCreated,
    builtApplications,
    note:
      'Repo history is parsed from committed reports/daily/*.md; builtApplications counts committed applications/ folders. Live discovered problems/sources are SQLite rows and reset on host restart; no problem is fabricated to refill the page.',
  };
}

function countBy<T extends string>(values: T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

/**
 * Public Bug & Security Repair summary: counts only. Titles, evidence,
 * root causes and repair actions stay operator-only via GET /bugs and
 * POST /bugs/:id/repair.
 */
export function bugRepairSummary(rootDir: string, bugs: BugReportDTO[]) {
  const failureText = readText(
    path.join(rootDir, 'reports', 'memory', 'failures.jsonl'),
    2_000_000,
  );
  const failureStages: string[] = [];
  for (const line of failureText.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as { stage?: unknown };
      if (typeof row.stage === 'string') failureStages.push(row.stage);
    } catch {
      // Malformed row: skipped, never counted.
    }
  }
  const openStatuses = new Set([
    'open',
    'analyzing',
    'repairing',
    'requires_approval',
    'failed',
  ]);
  return {
    total: bugs.length,
    open: bugs.filter((b) => openStatuses.has(b.status)).length,
    resolved: bugs.filter((b) => b.status === 'resolved' || b.status === 'verified')
      .length,
    byStatus: countBy(bugs.map((b) => b.status)),
    bySeverity: countBy(bugs.map((b) => b.severity)),
    persistedFailureLessons: failureStages.length,
    failureLessonsByStage: countBy(failureStages),
    note:
      'Counts only for visitors. Bug titles/evidence and repair/scan actions are operator-only. Persisted failure lessons are counted from committed reports/memory/failures.jsonl and survive host restarts; live bug rows reset with SQLite.',
  };
}

/** Honest reset-state for operator-created ThinkSpace/Cognitive data. */
export function operatorResetState(kind: 'thinkspaces' | 'cognitive', liveCount: number) {
  return {
    liveCount,
    persisted: false,
    note:
      kind === 'thinkspaces'
        ? 'ThinkSpaces are operator-created SQLite rows on the free host and reset on restart/redeploy; the seeded Innovation Canvas is recreated honestly, operator canvases are not fabricated back. Writes stay operator-locked.'
        : 'Cognitive sessions are operator-created SQLite rows on the free host and reset on restart/redeploy; past sessions are not fabricated back. Running/streaming stays operator-locked.',
  };
}
