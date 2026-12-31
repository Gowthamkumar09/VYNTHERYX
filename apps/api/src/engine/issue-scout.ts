import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { CoreAgentGateway } from './core-agents.js';
import {
  fenceUntrustedContent,
  UNTRUSTED_CONTENT_RULE,
} from '../security/prompt-fencing.js';

/**
 * GitHub Issue Scout + Solver (approval-gated, anti-spam).
 *
 * Scout: searches EXTERNAL open issues via the public GitHub Search API,
 * filters out crowded/stale/thin issues, and scores what remains.
 * Solver: deep-research proposal for ONE scouted issue (root-cause
 * hypotheses, files to inspect, fix plan, test plan, risks).
 *
 * Hard rules: nothing here comments, forks, branches or opens PRs.
 * A proposal is a draft for the operator; a human decides, a human
 * submits. Quality over count — no spam PRs, ever.
 */
export interface ScoutedIssue {
  repo: string;
  number: number;
  title: string;
  url: string;
  labels: string[];
  comments: number;
  updatedAt: string;
  bodyChars: number;
  score: number;
  reasons: string[];
  language: string;
  /** Language agent this work routes to (c/java/cpp engineers get real work). */
  assignedAgent: string;
}

export interface SolveProposal {
  issueUrl: string;
  assignedAgent?: string;
  status: 'draft-awaiting-operator-approval';
  summary: string;
  rootCauseHypotheses: string[];
  filesToInspect: string[];
  fixPlan: string[];
  testPlan: string[];
  risks: string[];
  createdAt: string;
}

export type ScoutSolveStageStatus = 'pending' | 'running' | 'done' | 'failed';
export interface ScoutSolveStage {
  key: string;
  label: string;
  status: ScoutSolveStageStatus;
  detail: string;
  startedAt: string | null;
  finishedAt: string | null;
}
export interface ScoutSolveRun {
  id: string;
  issueUrl: string;
  repo: string;
  number: number;
  title: string;
  assignedAgent: string;
  status: 'running' | 'done' | 'failed';
  stages: ScoutSolveStage[];
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface ScoutState {
  lastRunAt: string | null;
  query: string;
  issues: ScoutedIssue[];
  proposals: SolveProposal[];
  solveRun: ScoutSolveRun | null;
  error: string | null;
}

export const SCOUT_QUERY =
  'is:issue is:open label:"good first issue" language:TypeScript comments:<15';

/**
 * Scout languages: TypeScript (core strength) plus C / Java / C++ so the
 * c-engineer, java-engineer and cpp-engineer agents get real external
 * work instead of honest-idle empty scans. Same anti-spam filters apply.
 */
export const SCOUT_LANGUAGES = [
  { language: 'TypeScript', assignedAgent: 'javascript-engineer' },
  { language: 'C', assignedAgent: 'c-engineer' },
  { language: 'Java', assignedAgent: 'java-engineer' },
  { language: 'C++', assignedAgent: 'cpp-engineer' },
] as const;

export function scoutQueryFor(language: string): string {
  return `is:issue is:open label:"good first issue" language:${language} comments:<15`;
}

export function agentForLanguage(language: string): string {
  return SCOUT_LANGUAGES.find((l) => l.language === language)?.assignedAgent
    ?? 'javascript-engineer';
}

const OWN_REPO = 'Gowthamkumar09/VYNTHERYX';

export function scoutPath(reportsDir: string): string {
  return path.join(reportsDir, 'issue-scout.json');
}

export function loadScoutState(reportsDir: string): ScoutState {
  try {
    const parsed = JSON.parse(fs.readFileSync(scoutPath(reportsDir), 'utf8')) as Partial<ScoutState>;
    return {
      lastRunAt: parsed.lastRunAt ?? null,
      query: parsed.query ?? SCOUT_QUERY,
      issues: parsed.issues ?? [],
      // Drop empty/fake drafts saved before the reality gate (0 fix steps).
      proposals: (parsed.proposals ?? []).filter((p) => isRealProposal(p)),
      solveRun: parsed.solveRun ?? null,
      error: parsed.error ?? null,
    };
  } catch {
    return { lastRunAt: null, query: SCOUT_QUERY, issues: [], proposals: [], solveRun: null, error: null };
  }
}

function saveScoutState(reportsDir: string, state: ScoutState): void {
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.writeFileSync(scoutPath(reportsDir), JSON.stringify(state, null, 2));
}

interface SearchItem {
  number: number;
  title: string;
  html_url: string;
  repository_url: string;
  labels: Array<{ name: string }>;
  comments: number;
  updated_at: string;
  body: string | null;
  pull_request?: unknown;
  assignees?: unknown[];
}

/** Pure scoring/filtering so it is unit-testable without network. */
export function scoreScoutItems(items: SearchItem[], now = Date.now(), language = 'TypeScript'): ScoutedIssue[] {
  const out: ScoutedIssue[] = [];
  for (const item of items) {
    if (item.pull_request) continue;
    const repo = item.repository_url.replace('https://api.github.com/repos/', '');
    if (repo.toLowerCase() === OWN_REPO.toLowerCase()) continue;
    if ((item.assignees?.length ?? 0) > 0) continue; // already claimed
    const bodyChars = (item.body ?? '').length;
    if (bodyChars < 120) continue; // too thin to solve honestly
    if (item.comments > 15) continue; // crowded = spam risk
    const ageDays = (now - Date.parse(item.updated_at)) / 86_400_000;
    if (!Number.isFinite(ageDays) || ageDays > 90) continue; // stale
    const labels = item.labels.map((l) => l.name);
    const reasons: string[] = [];
    let score = 50;
    if (labels.some((l) => /help wanted/i.test(l))) { score += 15; reasons.push('help wanted'); }
    if (labels.some((l) => /bug/i.test(l))) { score += 10; reasons.push('labelled bug'); }
    if (item.comments === 0) { score += 10; reasons.push('no comments yet'); }
    else if (item.comments <= 3) { score += 5; reasons.push('few comments'); }
    if (ageDays <= 7) { score += 10; reasons.push('active this week'); }
    if (bodyChars >= 600) { score += 5; reasons.push('detailed report'); }
    out.push({
      repo, number: item.number, title: item.title, url: item.html_url,
      labels, comments: item.comments, updatedAt: item.updated_at,
      bodyChars, score: Math.min(100, score), reasons,
      language, assignedAgent: agentForLanguage(language),
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 10);
}

export async function runIssueScout(
  reportsDir: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<ScoutState> {
  const prev = loadScoutState(reportsDir);
  try {
    const byUrl = new Map<string, ScoutedIssue>();
    const errors: string[] = [];
    // Sequential: unauthenticated GitHub Search is 10 req/min; 4 languages
    // per 30-min always-on tick stays well inside it.
    for (const { language } of SCOUT_LANGUAGES) {
      const q = scoutQueryFor(language);
      const url = `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=20`;
      const res = await fetchFn(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'VYNTHERYX-Issue-Scout',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (!res.ok) { errors.push(`${language}: HTTP ${res.status}`); continue; }
      const data = (await res.json()) as { items?: SearchItem[] };
      for (const issue of scoreScoutItems(data.items ?? [], Date.now(), language)) {
        if (!byUrl.has(issue.url)) byUrl.set(issue.url, issue);
      }
    }
    if (byUrl.size === 0 && errors.length === SCOUT_LANGUAGES.length) {
      throw new Error(`GitHub search failed for all languages (${errors.join('; ')})`);
    }
    const issues = [...byUrl.values()].sort((a, b) => b.score - a.score).slice(0, 16);
    const state: ScoutState = {
      lastRunAt: new Date().toISOString(),
      query: SCOUT_LANGUAGES.map((l) => scoutQueryFor(l.language)).join(' | '),
      issues,
      proposals: prev.proposals,
      solveRun: prev.solveRun,
      error: errors.length ? `partial: ${errors.join('; ')}` : null,
    };
    saveScoutState(reportsDir, state);
    return state;
  } catch (err) {
    const state: ScoutState = {
      ...prev,
      lastRunAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : String(err),
    };
    saveScoutState(reportsDir, state);
    return state;
  }
}

// Reality gate: a proposal with empty fix/test steps is NOT a proposal.
// No .default([]) anywhere — missing/empty sections fail validation, the
// solver retries with the exact gaps, and after the retry budget the run
// fails honestly instead of showing green stages over 0 steps.
const step = z.string().trim().min(12).max(400);
const proposalSchema = z.object({
  summary: z.string().trim().min(40).max(800),
  rootCauseHypotheses: z.array(step).min(1).max(6),
  filesToInspect: z.array(z.string().trim().min(3).max(200)).min(1).max(10),
  fixPlan: z.array(step).min(2).max(8),
  testPlan: z.array(step).min(1).max(6),
  risks: z.array(step).min(1).max(6),
});

export type ProposalDraft = z.infer<typeof proposalSchema>;

/** Human-readable gaps in a candidate proposal; [] means real content. */
export function proposalGaps(data: unknown): string[] {
  const parsed = proposalSchema.safeParse(data);
  if (parsed.success) {
    // Reject placeholder filler that passes length checks.
    const all = [
      parsed.data.summary,
      ...parsed.data.rootCauseHypotheses,
      ...parsed.data.fixPlan,
      ...parsed.data.testPlan,
      ...parsed.data.risks,
    ].join(' ').toLowerCase();
    return /\b(tbd|todo|placeholder|lorem|n\/a)\b/.test(all)
      ? ['contains placeholder text (TBD/TODO/N/A)']
      : [];
  }
  return parsed.error.issues.map((i) => `${i.path.join('.') || 'proposal'}: ${i.message}`);
}

export function isRealProposal(p: Partial<SolveProposal> | null | undefined): boolean {
  return !!p && proposalGaps(p).length === 0;
}

/**
 * Deep-research solve proposal for one scouted issue. Draft only:
 * status stays awaiting-operator-approval; no GitHub write happens here.
 */
export const PROPOSAL_JSON_SCHEMA = {
  type: 'object',
  required: ['summary', 'rootCauseHypotheses', 'filesToInspect', 'fixPlan', 'testPlan', 'risks'],
  properties: {
    summary: { type: 'string', minLength: 40 },
    rootCauseHypotheses: { type: 'array', minItems: 1, items: { type: 'string' } },
    filesToInspect: { type: 'array', minItems: 1, items: { type: 'string' } },
    fixPlan: { type: 'array', minItems: 2, items: { type: 'string' } },
    testPlan: { type: 'array', minItems: 1, items: { type: 'string' } },
    risks: { type: 'array', minItems: 1, items: { type: 'string' } },
  },
} as const;

export async function proposeSolution(
  reportsDir: string,
  issue: ScoutedIssue,
  issueBody: string,
  gateway: CoreAgentGateway,
  onAttempt?: (attempt: number, gaps: string[]) => void,
): Promise<SolveProposal> {
  const MAX_ATTEMPTS = 3;
  let gaps: string[] = [];
  let parsed: ProposalDraft | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    onAttempt?.(attempt, gaps);
    const retryNote = gaps.length
      ? `\n\nYour previous attempt was REJECTED as empty/incomplete: ${gaps.join('; ')}. ` +
        'Return every section with real, specific content: summary 40+ chars, at least 1 root-cause ' +
        'hypothesis, 1 file/area to inspect, 2 concrete fix steps, 1 test step, 1 risk. No placeholders.'
      : '';
    const { data } = await gateway.generateJson<ProposalDraft>({
      temperature: 0.2,
      maxTokens: 2048,
      timeoutMs: 60_000,
      systemInstruction:
        'You are the VYNTHERYX Solver Agent. Research this external GitHub issue deeply and propose a fix plan. ' +
        'Be honest about uncertainty; never invent file contents you have not seen. ' +
        'Every JSON section is required and must contain real specific steps — empty arrays are rejected. ' +
        'The plan must include a failing-test-first step and must be small enough for one quality PR. ' +
        UNTRUSTED_CONTENT_RULE +
        ' Output JSON only matching the schema.',
      messages: [{
        role: 'user',
        // External issue text is untrusted data, fenced with a random
        // nonce; the retry note is operator-side and stays outside.
        content:
          `Repo: ${issue.repo}\nIssue #${issue.number}\nURL: ${issue.url}\n\n` +
          fenceUntrustedContent(
            `github-issue:${issue.repo}#${issue.number}`,
            `Title: ${issue.title}\nLabels: ${issue.labels.join(', ')}\n\n${issueBody}`,
            6000,
          ) +
          retryNote,
      }],
      jsonSchema: PROPOSAL_JSON_SCHEMA as unknown as Record<string, unknown>,
    });
    gaps = proposalGaps(data);
    if (gaps.length === 0) { parsed = proposalSchema.parse(data); break; }
  }
  if (!parsed) {
    // Honest failure: nothing is saved, stages must not show green.
    throw new Error(
      `Solver returned an empty/incomplete proposal after ${MAX_ATTEMPTS} attempts (${gaps.join('; ')}). ` +
      'No draft was saved — press Run scout to retry.',
    );
  }
  const proposal: SolveProposal = {
    issueUrl: issue.url,
    assignedAgent: issue.assignedAgent,
    status: 'draft-awaiting-operator-approval',
    ...parsed,
    createdAt: new Date().toISOString(),
  };
  const state = loadScoutState(reportsDir);
  state.proposals = [proposal, ...state.proposals.filter((p) => p.issueUrl !== issue.url)].slice(0, 20);
  saveScoutState(reportsDir, state);
  return proposal;
}

const SOLVE_STAGES: Array<[string, string]> = [
  ['picked', 'Pick random issue'],
  ['fetching', 'Fetch issue details'],
  ['researching', 'Deep research'],
  ['planning', 'Fix + test plan'],
  ['approval', 'Awaiting your approval'],
];

/** Random pick, preferring issues with no proposal yet so Run does new work. */
export function pickRandomScoutIssue(
  state: ScoutState,
  random: () => number = Math.random,
): ScoutedIssue | null {
  if (state.issues.length === 0) return null;
  const proposed = new Set(state.proposals.map((p) => p.issueUrl));
  const fresh = state.issues.filter((i) => !proposed.has(i.url));
  const pool = fresh.length > 0 ? fresh : state.issues;
  const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  return pool[idx];
}

function setStage(run: ScoutSolveRun, key: string, status: ScoutSolveStageStatus, detail: string): void {
  const now = new Date().toISOString();
  const stage = run.stages.find((s) => s.key === key);
  if (stage) {
    stage.status = status;
    stage.detail = detail;
    if (status === 'running' && !stage.startedAt) stage.startedAt = now;
    if (status === 'done' || status === 'failed') stage.finishedAt = now;
  }
  run.updatedAt = now;
}

function persistRun(reportsDir: string, run: ScoutSolveRun): ScoutState {
  const state = loadScoutState(reportsDir);
  state.solveRun = run;
  saveScoutState(reportsDir, state);
  return state;
}

/**
 * Create a live solve run for one randomly picked scouted issue.
 * Returns the existing run instead if one is already actively solving,
 * so double-clicks never start duplicate solver work.
 */
export function createScoutSolveRun(
  reportsDir: string,
  random: () => number = Math.random,
): { state: ScoutState; run: ScoutSolveRun | null; alreadyRunning: boolean } {
  const state = loadScoutState(reportsDir);
  const active = state.solveRun;
  if (active?.status === 'running' && Date.now() - Date.parse(active.updatedAt) < 5 * 60_000) {
    return { state, run: active, alreadyRunning: true };
  }
  const issue = pickRandomScoutIssue(state, random);
  if (!issue) return { state, run: null, alreadyRunning: false };
  const now = new Date().toISOString();
  const run: ScoutSolveRun = {
    id: `scout-solve-${Date.now()}`,
    issueUrl: issue.url,
    repo: issue.repo,
    number: issue.number,
    title: issue.title,
    assignedAgent: issue.assignedAgent,
    status: 'running',
    stages: SOLVE_STAGES.map(([key, label]) => ({
      key, label,
      status: key === 'picked' ? 'done' : 'pending',
      detail: key === 'picked' ? `Randomly picked ${issue.repo}#${issue.number} (${issue.score}/100)` : 'Waiting',
      startedAt: key === 'picked' ? now : null,
      finishedAt: key === 'picked' ? now : null,
    })),
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    error: null,
  };
  return { state: persistRun(reportsDir, run), run, alreadyRunning: false };
}

/**
 * Execute a created solve run, persisting every stage transition so the
 * dashboard polling GET /advanced/scout shows real live progress.
 * Internal only: fetches the public issue, deep-researches, and stores a
 * draft proposal. No comment/fork/branch/PR is ever created externally.
 */
export async function executeScoutSolveRun(
  reportsDir: string,
  runId: string,
  gateway: CoreAgentGateway,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<ScoutSolveRun | null> {
  const state = loadScoutState(reportsDir);
  const run = state.solveRun;
  if (!run || run.id !== runId) return run ?? null;
  const issue = state.issues.find((i) => i.url === run.issueUrl);
  try {
    if (!issue) throw new Error('Picked issue is no longer in scout results; press Run scout again.');
    setStage(run, 'fetching', 'running', `Reading ${issue.repo}#${issue.number} from GitHub`);
    persistRun(reportsDir, run);
    const res = await fetchFn(`https://api.github.com/repos/${issue.repo}/issues/${issue.number}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'VYNTHERYX-Issue-Scout',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) throw new Error(`GitHub issue fetch HTTP ${res.status}`);
    const data = (await res.json()) as { body?: string };
    setStage(run, 'fetching', 'done', `Issue body loaded (${(data.body ?? '').length} chars)`);
    setStage(run, 'researching', 'running', `${issue.assignedAgent} researching root cause`);
    setStage(run, 'planning', 'running', 'Drafting fix + test plan (empty plans are rejected and retried)');
    persistRun(reportsDir, run);
    const proposal = await proposeSolution(reportsDir, issue, data.body ?? '', gateway, (attempt, gaps) => {
      if (attempt > 1) {
        setStage(run, 'planning', 'running',
          `Attempt ${attempt}/3 — previous draft rejected: ${gaps.join('; ').slice(0, 180)}`);
        persistRun(reportsDir, run);
      }
    });
    if (!isRealProposal(proposal)) {
      throw new Error('Solver proposal failed the reality gate (empty fix/test steps); no draft saved.');
    }
    // proposeSolution rewrote the state file; reload run object is ours,
    // persistRun merges it back without dropping the new proposal.
    setStage(run, 'researching', 'done', proposal.summary.slice(0, 160));
    setStage(run, 'planning', 'done', `${proposal.fixPlan.length} fix step(s), ${proposal.testPlan.length} test step(s) drafted`);
    setStage(run, 'approval', 'done', 'Draft ready below — nothing submitted. You approve, human submits.');
    run.status = 'done';
    run.finishedAt = new Date().toISOString();
    run.error = null;
    persistRun(reportsDir, run);
    return run;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const running = run.stages.filter((s) => s.status === 'running');
    if (running.length > 0) {
      for (const stage of running) setStage(run, stage.key, 'failed', message);
    } else {
      const current = run.stages.find((s) => s.status === 'pending');
      if (current) setStage(run, current.key, 'failed', message);
    }
    run.status = 'failed';
    run.error = message;
    run.finishedAt = new Date().toISOString();
    persistRun(reportsDir, run);
    return run;
  }
}
