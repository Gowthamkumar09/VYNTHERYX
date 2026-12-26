/**
 * Self-improvement engine (owner request 2026-12-26): VYNTHERYX develops
 * itself and adds new features to itself, safely.
 *
 * Before this, open issues filled every daily slot, so self-feature
 * proposals never ran. Now a small number of slots are reserved daily for
 * self-improvement of the main repo only. Every proposal — model-written
 * or deterministic fallback — must pass the same quality gate before it
 * enters the queue: concrete problem, testable acceptance criteria, safe
 * existing target files (or an executed test path), no workflow/secret
 * paths, and dedupe against open/recent work. Passing the gate only
 * queues the work; the existing patch guardrails + full test suite +
 * repair-retry still decide whether anything ships.
 */
import type { IssueCategory } from '@vyntheryx/shared';
import { isDuplicateTitle } from './shared-memory.js';

export interface SelfProposal {
  repoFullName: string;
  title: string;
  category: IssueCategory;
  priority: 'critical' | 'high' | 'medium' | 'low';
  assignedAgent: string;
  problem: string;
  expectedBehavior: string;
  acceptanceCriteria: string[];
  targetFiles: string[];
}

export interface ScoredSelfProposal extends SelfProposal {
  selfScore: number;
}

/** Reserve 2 of 10 daily slots for self-features (1 on small runs). */
export function selfFeatureSlots(maxCommits: number): number {
  if (maxCommits <= 1) return 0;
  if (maxCommits < 5) return 1;
  return 2;
}

const ALLOWED_CATEGORIES = new Set<IssueCategory>([
  'feature',
  'enhancement',
  'agent-improvement',
  'automation',
  'performance',
  'testing',
]);

const EXECUTED_TEST =
  /^(apps\/api\/test\/[^/]+\.test\.ts|agents\/[^/]+\/test\/[^/]+\.test\.mjs|packages\/[^/]+\/test\/[^/]+\.test\.ts)$/;

function unsafePath(rel: string): string | null {
  const p = rel.replace(/\\/g, '/');
  if (!p || p.startsWith('/') || p.split('/').includes('..')) return 'path escapes the repo';
  if (p.startsWith('.github/workflows/')) return 'workflow files are human-applied only';
  if (/(^|\/)\.env($|\.)/.test(p) || /secret|credential/i.test(p)) return 'secret-bearing path';
  if (p === 'package-lock.json') return 'lockfile churn is not a feature';
  return null;
}

export function scoreSelfProposal(p: SelfProposal): number {
  let score = 0;
  if (p.problem.trim().length >= 80) score += 25;
  else if (p.problem.trim().length >= 40) score += 15;
  if (p.expectedBehavior.trim().length >= 60) score += 20;
  score += Math.min(30, p.acceptanceCriteria.length * 10);
  if (p.targetFiles.some((f) => EXECUTED_TEST.test(f))) score += 15;
  if (p.category === 'feature' || p.category === 'agent-improvement') score += 10;
  return score;
}

export const SELF_QUALITY_MIN_SCORE = 60;

export function gateSelfProposals(
  proposals: SelfProposal[],
  options: {
    mainRepoFullName: string;
    existingTitles: string[];
    fileExists: (relativePath: string) => boolean;
    maxKept: number;
  },
): {
  kept: ScoredSelfProposal[];
  skipped: Array<{ task: SelfProposal; reason: string }>;
} {
  const kept: ScoredSelfProposal[] = [];
  const skipped: Array<{ task: SelfProposal; reason: string }> = [];
  const known = [...options.existingTitles];

  const scored = proposals
    .map((p) => ({ ...p, selfScore: scoreSelfProposal(p) }))
    .sort((a, b) => b.selfScore - a.selfScore);

  for (const p of scored) {
    const reject = (reason: string) => skipped.push({ task: p, reason });
    if (kept.length >= options.maxKept) {
      reject('self-feature daily cap reached');
      continue;
    }
    if (p.repoFullName !== options.mainRepoFullName) {
      reject('self-improvement targets the main repo only');
      continue;
    }
    if (!ALLOWED_CATEGORIES.has(p.category)) {
      reject(`category ${p.category} is not a self-feature category`);
      continue;
    }
    if (p.title.trim().length < 12) {
      reject('title too vague');
      continue;
    }
    if (p.problem.trim().length < 40 || p.expectedBehavior.trim().length < 30) {
      reject('problem/expected behaviour too vague to verify');
      continue;
    }
    if (
      p.acceptanceCriteria.length < 2 ||
      p.acceptanceCriteria.some((c) => c.trim().length < 10)
    ) {
      reject('needs at least two concrete acceptance criteria');
      continue;
    }
    if (p.targetFiles.length < 1 || p.targetFiles.length > 4) {
      reject('needs 1-4 target files (small, reviewable change)');
      continue;
    }
    if (/rotate.*(secret|credential|api[- ]?key)|secret values/i.test(`${p.title} ${p.problem}`)) {
      reject('secret handling is human-only, never a self-feature');
      continue;
    }
    const badPath = p.targetFiles.map(unsafePath).find(Boolean);
    if (badPath) {
      reject(badPath);
      continue;
    }
    const missing = p.targetFiles.filter(
      (f) => !options.fileExists(f) && !EXECUTED_TEST.test(f),
    );
    if (missing.length > 0) {
      reject(`target file does not exist: ${missing.join(', ')}`);
      continue;
    }
    if (p.selfScore < SELF_QUALITY_MIN_SCORE) {
      reject(`quality score ${p.selfScore} below ${SELF_QUALITY_MIN_SCORE}`);
      continue;
    }
    if (isDuplicateTitle(p.title, known)) {
      reject('duplicate of open/recent work');
      continue;
    }
    // Self-features never claim critical; cap priority so issue work wins ties.
    kept.push({ ...p, priority: p.priority === 'critical' ? 'high' : p.priority });
    known.push(p.title);
  }
  return { kept, skipped };
}

/**
 * Deterministic fallback backlog: if the model is down/rate-limited or
 * returns unusable JSON, the self-improvement queue still gets concrete,
 * gated candidates instead of silently doing nothing. Each entry is a
 * real, small, testable improvement to VYNTHERYX itself; dedupe removes
 * any that already shipped or are already open.
 */
export function fallbackSelfProposals(mainRepoFullName: string): SelfProposal[] {
  const base = { repoFullName: mainRepoFullName };
  return [
    {
      ...base,
      title: 'Expose self-improvement queue status in ecosystem overview',
      category: 'feature',
      priority: 'medium',
      assignedAgent: 'Backend Agent',
      problem:
        'The daily engine now reserves self-improvement slots, but operators cannot see the reserved-slot count, gated proposals, or skip reasons without reading raw daily reports.',
      expectedBehavior:
        'Ecosystem overview includes self-improvement status: reserved slots, last gated proposal titles with scores, and skip reasons, all read-only and covered by tests.',
      acceptanceCriteria: [
        'Overview response contains a selfImprovement section with reserved slots and recent proposal outcomes.',
        'Existing overview fields and auth behaviour are unchanged; new tests cover the added section.',
      ],
      targetFiles: [
        'apps/api/src/routes/ecosystem.ts',
        'apps/api/test/self-improve.test.ts',
      ],
    },
    {
      ...base,
      title: 'Add Groq JSON failure retry with bounded backoff to model gateway',
      category: 'agent-improvement',
      priority: 'high',
      assignedAgent: 'Backend Agent',
      problem:
        'Daily runs repeatedly lose tasks to Groq json_validate_failed (400) and 429 responses with no retry, so one malformed model reply kills an otherwise valid task.',
      expectedBehavior:
        'Model gateway retries JSON validation failures and rate limits a bounded number of times with backoff and a stricter JSON reminder, then fails loudly with the original error.',
      acceptanceCriteria: [
        'A first json_validate_failed response followed by valid JSON succeeds without caller changes.',
        'Retries are capped, never retry auth errors, and tests prove both paths with a fake provider.',
      ],
      targetFiles: ['apps/api/src/ai/gateway.ts', 'apps/api/test/self-improve.test.ts'],
    },
    {
      ...base,
      title: 'Append per-run sections to daily report instead of overwriting',
      category: 'automation',
      priority: 'medium',
      assignedAgent: 'Documentation Agent',
      problem:
        'Multiple daily runs overwrite the same report file, so earlier verified successes are hidden behind a later 0/10 report and the project looks dead when it is not.',
      expectedBehavior:
        'Each run appends a timestamped section to the day report (or writes a run-suffixed file) so every run outcome stays visible and auditable.',
      acceptanceCriteria: [
        'Two runs on the same day both appear in the committed report with their own verified counts.',
        'Report commit behaviour and outcome exit codes are unchanged; tests cover the append path.',
      ],
      targetFiles: [
        'apps/api/src/engine/daily-engineering.ts',
        'apps/api/test/self-improve.test.ts',
      ],
    },
  ];
}
