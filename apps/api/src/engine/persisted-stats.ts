/**
 * Persisted (repo-committed) stats for the public view.
 *
 * Render free tier disk is ephemeral: SQLite counters reset on every
 * restart/redeploy, so the public site showed empty counters, no
 * reports and a false "no provider" state. The truth that survives is
 * what is committed in the repo: reports/daily/*.md, applications/*,
 * the README generated-repos table and reports/ml attempts. Read those
 * from disk and label them as persisted history, never as live counts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseGeneratedRepos } from './generated-repos-readme.js';

export interface PersistedStats {
  dailyReportDays: number;
  latestDailyReportDate: string | null;
  applicationsOnDisk: number;
  generatedReposPublished: number;
  mlAttemptsLogged: number;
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
  return {
    dailyReportDays: reportFiles.length,
    latestDailyReportDate: reportFiles.length
      ? reportFiles[reportFiles.length - 1].replace('.md', '')
      : null,
    applicationsOnDisk: countDirs(path.join(rootDir, 'applications')),
    generatedReposPublished,
    mlAttemptsLogged,
    note:
      'Persisted history committed in the repo (reports/, applications/, README table). ' +
      'Live DB counters reset when the free host restarts; zeros there mean "reset", not "nothing ever happened".',
  };
}
