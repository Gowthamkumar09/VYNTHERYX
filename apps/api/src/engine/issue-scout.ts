import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { CoreAgentGateway } from './core-agents.js';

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

export interface ScoutState {
  lastRunAt: string | null;
  query: string;
  issues: ScoutedIssue[];
  proposals: SolveProposal[];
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
    return JSON.parse(fs.readFileSync(scoutPath(reportsDir), 'utf8')) as ScoutState;
  } catch {
    return { lastRunAt: null, query: SCOUT_QUERY, issues: [], proposals: [], error: null };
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

const proposalSchema = z.object({
  summary: z.string().min(1).max(800),
  rootCauseHypotheses: z.array(z.string().max(400)).max(6).default([]),
  filesToInspect: z.array(z.string().max(200)).max(10).default([]),
  fixPlan: z.array(z.string().max(400)).max(8).default([]),
  testPlan: z.array(z.string().max(400)).max(6).default([]),
  risks: z.array(z.string().max(400)).max(6).default([]),
});

/**
 * Deep-research solve proposal for one scouted issue. Draft only:
 * status stays awaiting-operator-approval; no GitHub write happens here.
 */
export async function proposeSolution(
  reportsDir: string,
  issue: ScoutedIssue,
  issueBody: string,
  gateway: CoreAgentGateway,
): Promise<SolveProposal> {
  const { data } = await gateway.generateJson<z.infer<typeof proposalSchema>>({
    temperature: 0.2,
    maxTokens: 2048,
    timeoutMs: 60_000,
    systemInstruction:
      'You are the VYNTHERYX Solver Agent. Research this external GitHub issue deeply and propose a fix plan. ' +
      'Be honest about uncertainty; never invent file contents you have not seen. ' +
      'The plan must include a failing-test-first step and must be small enough for one quality PR. ' +
      'Output JSON only matching the schema.',
    messages: [{
      role: 'user',
      content: `Repo: ${issue.repo}\nIssue #${issue.number}: ${issue.title}\nURL: ${issue.url}\nLabels: ${issue.labels.join(', ')}\n\n${issueBody.slice(0, 6000)}`,
    }],
    jsonSchema: { type: 'object' },
  });
  const parsed = proposalSchema.parse(data);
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
