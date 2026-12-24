/**
 * Shared memory for agents/orchestrator.
 *
 * Before proposing work, agents read recent daily reports, shipped/failed
 * patch titles and open issues, and dedupe against them — the duplicate
 * issues #4/#5 happened because nothing checked what was already done.
 * Pure helpers here; persistence stays in VyntheryxStore.
 */

export interface SharedMemory {
  recentReportSummaries: string[];
  recentTaskTitles: string[];
  failedTaskTitles: string[];
  openIssueTitles: string[];
}

export function normaliseTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/^(feat|fix|docs|test|security|chore|feature)(\([^)]+\))?:\s*/i, '')
    .replace(/\[.*?\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(title: string): Set<string> {
  return new Set(normaliseTitle(title).split(' ').filter((w) => w.length > 2));
}

export function titleSimilarity(a: string, b: string): number {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function isDuplicateTitle(
  title: string,
  knownTitles: string[],
  threshold = 0.6,
): boolean {
  const norm = normaliseTitle(title);
  return knownTitles.some(
    (known) =>
      normaliseTitle(known) === norm || titleSimilarity(title, known) >= threshold,
  );
}

export function filterDuplicateTasks<T extends { title: string }>(
  tasks: T[],
  memory: SharedMemory,
): { kept: T[]; skipped: Array<{ task: T; reason: string }> } {
  const known = [
    ...memory.recentTaskTitles,
    ...memory.openIssueTitles,
  ];
  const kept: T[] = [];
  const skipped: Array<{ task: T; reason: string }> = [];
  for (const task of tasks) {
    if (isDuplicateTitle(task.title, [...known, ...kept.map((k) => k.title)])) {
      skipped.push({ task, reason: 'duplicate of recent/open work (shared memory)' });
    } else {
      kept.push(task);
    }
  }
  return { kept, skipped };
}

/** Compact prompt block; capped so it fits free-tier token budgets. */
export function formatSharedMemoryForPrompt(
  memory: SharedMemory,
  maxChars = 2400,
): string {
  const parts: string[] = ['Shared memory (do not repeat this work):'];
  if (memory.recentTaskTitles.length > 0) {
    parts.push(
      `Recently shipped/proposed:\n${memory.recentTaskTitles.slice(0, 15).map((t) => `- ${t}`).join('\n')}`,
    );
  }
  if (memory.failedTaskTitles.length > 0) {
    parts.push(
      `Recently failed/rolled back (avoid same approach):\n${memory.failedTaskTitles.slice(0, 10).map((t) => `- ${t}`).join('\n')}`,
    );
  }
  if (memory.openIssueTitles.length > 0) {
    parts.push(
      `Open issues:\n${memory.openIssueTitles.slice(0, 15).map((t) => `- ${t}`).join('\n')}`,
    );
  }
  if (memory.recentReportSummaries.length > 0) {
    parts.push(
      `Recent daily reports:\n${memory.recentReportSummaries.slice(0, 3).join('\n---\n')}`,
    );
  }
  return parts.join('\n').slice(0, maxChars);
}

export function buildSharedMemory(params: {
  reports: Array<{
    summaryMarkdown: string;
    items: Array<{ title: string; stage: string }>;
  }>;
  openIssueTitles: string[];
}): SharedMemory {
  const recentTaskTitles: string[] = [];
  const failedTaskTitles: string[] = [];
  for (const report of params.reports.slice(0, 7)) {
    for (const item of report.items) {
      if (item.stage === 'failed') failedTaskTitles.push(item.title);
      else recentTaskTitles.push(item.title);
    }
  }
  return {
    recentReportSummaries: params.reports
      .slice(0, 3)
      .map((r) => r.summaryMarkdown.slice(0, 800)),
    recentTaskTitles: [...new Set(recentTaskTitles)],
    failedTaskTitles: [...new Set(failedTaskTitles)],
    openIssueTitles: params.openIssueTitles,
  };
}
