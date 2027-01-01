/**
 * Issue-driven daily work.
 *
 * The daily loop used to ask the model for fresh proposals while shared
 * memory deduped them against open-issue titles — so genuinely open work
 * (CLI validation, manifest schema, …) blocked every matching proposal
 * and the loop shipped 0 improvement commits. Now open GitHub issues are
 * the seed queue: they become tasks first, in security/validation
 * priority order, and model discovery only fills the remaining slots.
 * Closed issues never seed and never block.
 */
import type { IssueCategory } from '@vyntheryx/shared';
import {
  filterDuplicateTasks,
  isDuplicateTitle,
  type SharedMemory,
} from './shared-memory.js';

export interface IssueSeedInput {
  repoFullName: string;
  issueNumber: number;
  title: string;
  body?: string;
  labels?: string[];
  category?: IssueCategory;
  priority?: 'critical' | 'high' | 'medium' | 'low';
  state: 'open' | 'closed';
  htmlUrl?: string;
}

export interface SeededTask {
  repoFullName: string;
  title: string;
  category: IssueCategory;
  priority: 'critical' | 'high' | 'medium' | 'low';
  assignedAgent: string;
  problem: string;
  expectedBehavior: string;
  acceptanceCriteria: string[];
  targetFiles: string[];
  sourceIssueNumber: number;
  sourceIssueUrl: string | null;
}

/**
 * Priority tiers (lower = sooner). Security/validation chain first:
 * CLI/input validation → manifest schema/cache → database path →
 * credential handling → other security → labelled priority → rest.
 */
export function isMissionIssue(issue: Pick<IssueSeedInput,'title'|'labels'>): boolean {
  return /^\[mission\]/i.test(issue.title.trim()) ||
    (issue.labels ?? []).some((l) => l.toLowerCase() === 'mission');
}

/**
 * Infrastructure issues that hold state, not work. The encrypted
 * operator-state vault lives on a dedicated open issue (title must stay
 * in sync with STATE_VAULT_ISSUE_TITLE in operator-state-vault.ts;
 * importing that module here would pull the DB layer into seeding).
 * The 2027-01-01 daily run queued vault issue #68 as a task and only
 * the time budget stopped the bot attempting a patch for it — seeding
 * must never offer it, and it must not eat a queue slot.
 */
export function isNonWorkIssue(issue: Pick<IssueSeedInput,'title'|'labels'>): boolean {
  return /^\[vyntheryx state vault\]/i.test(issue.title.trim()) ||
    (issue.labels ?? []).some((l) =>
      ['state-vault', 'do-not-edit', 'do not edit'].includes(l.toLowerCase()),
    );
}

export function issuePriorityTier(issue: IssueSeedInput): number {
  // Operator-approved Mission Control missions outrank every other tier:
  // run #17 ML-ordered mission issue #50 last and the budget died first.
  if (isMissionIssue(issue)) return -1;
  const text = `${issue.title} ${(issue.labels ?? []).join(' ')}`.toLowerCase();
  if (/\b(cli|command[- ]line|input|argv|argument)\b.*\bvalid|valid.*\b(cli|input|argv)\b/.test(text)) return 0;
  if (/manifest/.test(text)) return 1;
  if (/dbpath|database path|db path/.test(text)) return 2;
  if (/credential|secret|token handling|api[- ]?key/.test(text)) return 3;
  if (issue.category === 'security' || /\bsecurity\b|vulnerab|injection|sanitise|sanitize/.test(text)) return 4;
  if (issue.priority === 'critical' || /\bcritical\b/.test(text)) return 5;
  if (issue.priority === 'high' || /\bhigh\b/.test(text)) return 6;
  if (issue.category === 'bug') return 7;
  if (issue.category === 'testing' || issue.category === 'documentation') return 9;
  return 8;
}

const TIER_PRIORITY: Array<SeededTask['priority']> = [
  'critical', 'high', 'high', 'critical', 'critical',
  'critical', 'high', 'medium', 'medium', 'low',
];

function agentFor(issue: IssueSeedInput, tier: number): string {
  if (tier >= 0 && tier <= 4) return 'Security Agent';
  if (issue.category === 'testing') return 'Testing Agent';
  if (issue.category === 'documentation') return 'Documentation Agent';
  if (issue.category === 'performance') return 'Performance Agent';
  return 'Backend Agent';
}

/**
 * Acceptance criteria come from the issue body itself (checkbox lines,
 * checked state preserved so human markers like screenshot approval
 * survive seeding). Generic fallback only when the issue has none.
 */
export function parseAcceptanceCriteria(body: string, issueNumber: number): string[] {
  const boxes = [...body.matchAll(/^\s*- \[([ xX])\]\s+(.+)$/gm)].map(
    (m) => `[${m[1].toLowerCase()}] ${m[2].trim()}`.slice(0, 300),
  );
  if (boxes.length > 0) return boxes.slice(0, 12);
  return [
    `The behaviour described in issue #${issueNumber} is fixed in the real code path, not dead code.`,
    'Existing test suite still passes and new/updated tests cover the fix.',
  ];
}

/** Pull plausible repo-relative file paths out of an issue body. */
export function extractTargetFiles(body: string): string[] {
  const found = body.match(
    /(?:apps|agents|packages|src|test|tests|docs)\/[\w./-]+\.(?:ts|tsx|js|mjs|json|md)/g,
  );
  return [...new Set(found ?? [])].slice(0, 3);
}

export function seedTasksFromIssues(
  issues: IssueSeedInput[],
  options: { maxTasks: number; allowedRepos?: Set<string> },
): SeededTask[] {
  const open = issues.filter(
    (i) =>
      i.state === 'open' &&
      !isNonWorkIssue(i) &&
      (!options.allowedRepos || options.allowedRepos.has(i.repoFullName)),
  );
  const sorted = [...open].sort(
    (a, b) =>
      issuePriorityTier(a) - issuePriorityTier(b) ||
      a.issueNumber - b.issueNumber,
  );
  const tasks: SeededTask[] = [];
  for (const issue of sorted) {
    if (tasks.length >= options.maxTasks) break;
    // Dedupe among seeded tasks themselves (duplicate open issues).
    if (isDuplicateTitle(issue.title, tasks.map((t) => t.title))) continue;
    const tier = issuePriorityTier(issue);
    const body = (issue.body ?? '').trim();
    tasks.push({
      repoFullName: issue.repoFullName,
      title: issue.title,
      category: issue.category ?? (tier >= 0 && tier <= 4 ? 'security' : 'enhancement'),
      priority: tier < 0 ? 'critical' : TIER_PRIORITY[tier],
      assignedAgent: agentFor(issue, tier),
      problem:
        `Open GitHub issue #${issue.issueNumber}: ${issue.title}` +
        (body ? `\n\n${body.slice(0, 1500)}` : ''),
      expectedBehavior: `Issue #${issue.issueNumber} is genuinely fixed in code with tests proving it; do not claim the fix without wiring it into the real execution path.`,
      acceptanceCriteria: parseAcceptanceCriteria(body, issue.issueNumber),
      targetFiles: extractTargetFiles(body),
      sourceIssueNumber: issue.issueNumber,
      sourceIssueUrl: issue.htmlUrl ?? null,
    });
  }
  return tasks;
}

/**
 * Seeded issue tasks first; discovery fills remaining slots. Discovery
 * dedupe still applies against recent work and against the seeded tasks,
 * but open-issue titles no longer block (the seeded tasks ARE that work)
 * and closed issues are not in memory, so they never block either.
 */
export function mergeSeededAndDiscovery<T extends { title: string }>(
  seeded: SeededTask[],
  discovery: T[],
  maxTasks: number,
  memory: SharedMemory,
): { tasks: Array<SeededTask | T>; skipped: Array<{ task: T; reason: string }> } {
  const discoveryMemory: SharedMemory = { ...memory, openIssueTitles: [] };
  const deduped = filterDuplicateTasks(discovery, discoveryMemory);
  const kept: T[] = [];
  const skipped = [...deduped.skipped];
  for (const task of deduped.kept) {
    if (isDuplicateTitle(task.title, seeded.map((s) => s.title))) {
      skipped.push({
        task,
        reason: 'duplicate of seeded open-issue task (issue-driven queue)',
      });
    } else {
      kept.push(task);
    }
  }
  return {
    tasks: [...seeded, ...kept].slice(0, maxTasks),
    skipped,
  };
}

export interface IssueSeedLoad {
  issues: IssueSeedInput[];
  source: 'github' | 'fallback';
  note: string | null;
}

/**
 * Load open issues from the GitHub API. Any failure (no token, non-OK,
 * network throw) falls back to the locally synced issue records so the
 * daily run never aborts on issue seeding.
 */
export async function loadIssueSeeds(params: {
  repoFullName: string;
  token: string | null;
  fallbackIssues: IssueSeedInput[];
  fetchImpl?: typeof fetch;
}): Promise<IssueSeedLoad> {
  const fallback = (note: string): IssueSeedLoad => ({
    issues: params.fallbackIssues,
    source: 'fallback',
    note,
  });
  if (!params.token) {
    return fallback(
      'Issue seeding: no GitHub token; using locally synced issue records.',
    );
  }
  try {
    const doFetch = params.fetchImpl ?? fetch;
    const res = await doFetch(
      `https://api.github.com/repos/${params.repoFullName}/issues?state=open&per_page=50`,
      {
        headers: {
          Authorization: `Bearer ${params.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    if (!res.ok) {
      return fallback(
        `Issue seeding: GitHub API returned ${res.status}; using locally synced issue records.`,
      );
    }
    const data = (await res.json()) as Array<{
      number: number;
      title: string;
      body: string | null;
      state: 'open' | 'closed';
      html_url: string;
      labels: Array<{ name: string } | string>;
      pull_request?: unknown;
    }>;
    return {
      issues: data
        .filter((i) => !i.pull_request)
        .map((i) => ({
          repoFullName: params.repoFullName,
          issueNumber: i.number,
          title: i.title,
          body: i.body ?? '',
          labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)),
          state: i.state,
          htmlUrl: i.html_url,
        })),
      source: 'github',
      note: null,
    };
  } catch (err) {
    return fallback(
      `Issue seeding: GitHub API unreachable (${err instanceof Error ? err.message : String(err)}); using locally synced issue records.`,
    );
  }
}
