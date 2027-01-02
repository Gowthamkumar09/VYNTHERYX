import crypto from 'node:crypto';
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
 * Solver: grounded exact solution for ONE scouted issue. It reads the
 * external repo tree + selected real files first; invented paths fail.
 *
 * Operator Run scout triggers: grounded solve -> verification -> dedupe
 * -> direct comment automatically. Kill switch:
 * VYNTHERYX_SCOUT_AUTO_COMMENT=0. Rate limit:
 * VYNTHERYX_SCOUT_AUTO_COMMENT_MIN_INTERVAL_MS (default 15 min, 1/run).
 * No fork/branch/PR. Fake/invented proposals are rejected, never posted.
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

export type SolveProposalStatus =
  | 'draft-awaiting-operator-approval'
  | 'commented'
  | 'rejected';

export interface SolveProposal {
  issueUrl: string;
  assignedAgent?: string;
  status: SolveProposalStatus;
  summary: string;
  exactSolution: string;
  evidence: Array<{ path: string; detail: string }>;
  rootCauseHypotheses: string[];
  filesToInspect: string[];
  fixPlan: string[];
  testPlan: string[];
  risks: string[];
  createdAt: string;
  proposalHash?: string;
  commentUrl?: string;
  commentId?: number;
  commentedAt?: string;
  rejectedAt?: string;
  commentError?: string;
  scope?: 'complete' | 'partial';
  scopeNote?: string;
  acceptanceCriteria?: Array<{ criterion: string; addressed: boolean; how: string }>;
  verification?: { level: 'exact' | 'direction'; checks: string[] };
  correctionCommentUrl?: string;
  correctionCommentId?: number;
  correctionCommentedAt?: string;
}

export interface RepoGrounding {
  defaultBranch: string;
  treePaths: string[];
  files: Array<{ path: string; content: string }>;
  truncated: boolean;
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
export interface ScoutSolveLog { at: string; stage: string; message: string }
export interface ScoutSolveRun {
  logs?: ScoutSolveLog[];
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
  /** True when operator clicked one specific issue (propose), not random Run. */
  targeted?: boolean;
}

export interface ScoutState {
  skippedIssues?: Array<{ url: string; reason: string; at: string }>;
  lastAutoCommentAt?: string | null;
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
      skippedIssues: parsed.skippedIssues ?? [],
      lastRunAt: parsed.lastRunAt ?? null,
      query: parsed.query ?? SCOUT_QUERY,
      issues: parsed.issues ?? [],
      // Drop empty/fake drafts saved before the reality gate (0 fix steps).
      proposals: (parsed.proposals ?? []).filter((p) => isRealProposal(p)),
      solveRun: parsed.solveRun ?? null,
      lastAutoCommentAt: parsed.lastAutoCommentAt ?? null,
      error: parsed.error ?? null,
    };
  } catch {
    return { skippedIssues: [], lastRunAt: null, query: SCOUT_QUERY, issues: [], proposals: [], solveRun: null, lastAutoCommentAt: null, error: null };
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

/**
 * Issues that can only be resolved by physically testing on real
 * hardware / a real device are not solvable from repo files and must
 * never receive a guessed comment. Returns the skip reason, or null
 * when the issue looks code-solvable. Mere platform mentions (e.g. a
 * Raspberry Pi config bug) do NOT skip — only a physical/manual test
 * requirement does.
 */
export function manualHardwareReason(
  title: string,
  labels: string[] = [],
  body = '',
): string | null {
  const labelText = labels.join(' ').toLowerCase();
  if (/(needs?[- ]hardware|hardware[- ]test|manual[- ]test|device[- ]test|real[- ]device|hardware-in-the-loop|hil\b|บอร์ดจริง)/.test(labelText)) {
    return `label requires manual/hardware testing (${labels.join(', ')})`;
  }
  const text = `${title}\n${body}`;
  const patterns: Array<[RegExp, string]> = [
    [/(test|try|verify|check|run|boot|flash)[^.]{0,80}\b(real|actual|physical)\s+(hardware|device|board|machine|raspberry\s*pi|pi\s*\d)/i, 'asks to test on real/physical hardware'],
    [/\b(real|actual|physical)\s+(hardware|device|board)\b[^.]{0,80}(test|try|verify|check|report|tell|see)/i, 'requires reporting from real/physical hardware'],
    [/(manual(ly)?\s+(test|testing|verif\w+|check)|hardware-in-the-loop|needs?\s+(a\s+)?(real\s+)?(device|hardware|board)\b)/i, 'requires manual/hardware testing'],
    [/(ลองบน|ทดสอบบน)[^\n]{0,60}(ตัวจริง|เครื่องจริง|บอร์ดจริง)|บอร์ดจริง|ฮาร์ดแวร์จริง/, 'asks to test on a real board/device (Thai)'],
    [/raspberry\s*pi\s*\d?\s*(ตัวจริง|เครื่องจริง)/i, 'asks to test on a real Raspberry Pi'],
  ];
  for (const [re, reason] of patterns) if (re.test(text)) return reason;
  return null;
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
    if (manualHardwareReason(item.title, labels, item.body ?? '')) continue; // physical testing only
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
      skippedIssues: prev.skippedIssues ?? [],
      lastRunAt: new Date().toISOString(),
      query: SCOUT_LANGUAGES.map((l) => scoutQueryFor(l.language)).join(' | '),
      issues,
      proposals: prev.proposals,
      solveRun: prev.solveRun,
      lastAutoCommentAt: prev.lastAutoCommentAt ?? null,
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
  exactSolution: z.string().trim().min(120).max(6000),
  evidence: z.array(z.object({
    path: z.string().trim().min(3).max(300),
    detail: z.string().trim().min(12).max(500),
  })).min(1).max(8),
  rootCauseHypotheses: z.array(step).min(1).max(6),
  filesToInspect: z.array(z.string().trim().min(3).max(200)).min(1).max(10),
  fixPlan: z.array(step).min(2).max(8),
  testPlan: z.array(step).min(1).max(6),
  risks: z.array(step).min(1).max(6),
  scope: z.enum(['complete', 'partial']).optional(),
  scopeNote: z.string().trim().max(600).optional(),
  acceptanceCriteria: z.array(z.object({
    criterion: z.string().trim().min(8).max(400),
    addressed: z.boolean(),
    how: z.string().trim().min(8).max(400),
  })).max(10).optional(),
});

export type ProposalDraft = z.infer<typeof proposalSchema>;

/** Coerce common model shape slips (string instead of array etc.). */
export function normalizeProposalData(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const obj = { ...(data as Record<string, unknown>) };
  const toList = (v: unknown): unknown => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') {
      return v.split(/\n|;/).map((x) => x.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);
    }
    return v;
  };
  for (const key of ['rootCauseHypotheses', 'fixPlan', 'testPlan', 'risks']) obj[key] = toList(obj[key]);
  if (typeof obj.filesToInspect === 'string') {
    obj.filesToInspect = obj.filesToInspect.split(/[\n,;]/).map((x) => x.trim().replace(/^`|`$/g, '')).filter(Boolean);
  }
  if (Array.isArray(obj.evidence)) {
    obj.evidence = obj.evidence.map((e) => {
      if (typeof e !== 'string') return e;
      const m = e.match(/^`?([^\s`:]+)`?\s*[:\-—]\s*(.+)$/);
      return m ? { path: m[1], detail: m[2] } : e;
    });
  } else if (typeof obj.evidence === 'string') {
    obj.evidence = toList(obj.evidence);
    if (Array.isArray(obj.evidence)) obj.evidence = (obj.evidence as unknown[]).map((e) => {
      if (typeof e !== 'string') return e;
      const m = e.match(/^`?([^\s`:]+)`?\s*[:\-—]\s*(.+)$/);
      return m ? { path: m[1], detail: m[2] } : e;
    });
  }
  return obj;
}


/** Acceptance criteria stated in the issue body (checkboxes, done-when, must/expected lines). */
export function extractAcceptanceCriteria(issueBody = ''): string[] {
  const out: string[] = [];
  for (const raw of issueBody.split('\n')) {
    const line = raw.trim().replace(/^[-*]\s*\[[ x]\]\s*/i, '').trim();
    if (line.length < 12 || line.length > 300) continue;
    if (/^[-*]\s*\[[ x]\]/i.test(raw.trim())
      || /(acceptance criteria|done when|definition of done|สำเร็จเมื่อ|fsck)/i.test(line)
      || /\b(must|should|expected|required to)\b/i.test(line)) out.push(line);
  }
  return [...new Set(out)].slice(0, 8);
}

const CODE_CALL_ALLOW = new Set(['if','for','while','switch','catch','return','sizeof','print','printf','println','console','assert','expect','describe','it','test','function','typeof','new','delete','await','throw']);

/**
 * Strong verification (v2): acceptance criteria, code semantics against
 * the real fetched files, and test-harness existence. This is what the
 * egg-os#7 comment lacked: it proposed sd_write(disk.root + at, shelf)
 * where `at` was already the absolute block, invented a test file, and
 * ignored the fsck-clean acceptance criterion. Any gap = no comment.
 */
export function strongVerificationGaps(
  data: ProposalDraft,
  grounding: RepoGrounding,
  issueBody = '',
): string[] {
  const gaps: string[] = [];
  const real = new Set(grounding.treePaths);
  const contents = grounding.files.map((f) => f.content).join('\n');
  const allText = [data.summary, data.exactSolution, ...data.fixPlan, ...data.testPlan, ...data.risks].join('\n');

  // Scope + acceptance criteria.
  if (!data.scope) gaps.push('scope is required: complete or partial');
  if (data.scope === 'partial' && (data.scopeNote ?? '').trim().length < 20) {
    gaps.push('partial scope must state exactly what is NOT addressed in scopeNote');
  }
  if (!data.acceptanceCriteria?.length) gaps.push('acceptanceCriteria is required: list each issue criterion and how it is met');
  for (const ac of data.acceptanceCriteria ?? []) {
    if (!ac.addressed && data.scope === 'complete') {
      gaps.push(`acceptance criterion not addressed but scope claims complete: ${ac.criterion.slice(0, 80)}`);
    }
  }
  const acText = (data.acceptanceCriteria ?? []).map((a) => `${a.criterion} ${a.how}`).join(' ').toLowerCase();
  for (const criterion of extractAcceptanceCriteria(issueBody)) {
    const words = [...new Set(criterion.toLowerCase().match(/[a-z][a-z0-9_]{3,}/g) ?? [])]
      .filter((w) => !['must','should','expected','when','with','that','this','file','files'].includes(w));
    const covered = words.length === 0 || words.some((w) => acText.includes(w) || allText.toLowerCase().includes(w));
    if (!covered) gaps.push(`issue acceptance criterion not covered: ${criterion.slice(0, 100)}`);
    if (/fsck/i.test(criterion) && !/fsck/i.test(allText)) {
      gaps.push('issue requires fsck-clean filesystem; proposal never addresses fsck/cluster freeing');
    }
  }

  // Test harness: no invented paths anywhere in solution/fix/test text,
  // and follow the issue's stated test route when it names one.
  const pathTokens = [...new Set(allText.match(/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]+/g) ?? [])];
  for (const token of pathTokens) {
    if (!real.has(token)) gaps.push(`invented path in solution/test plan not in repo tree: ${token}`);
  }
  const issueTestPaths = [...new Set(issueBody.match(/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]+/g) ?? [])]
    .filter((t) => real.has(t) && /(test|spec|pi\.py|prove)/i.test(t));
  for (const t of issueTestPaths) {
    if (!data.testPlan.join(' ').includes(t)) {
      gaps.push(`test plan must use the issue's stated test route: ${t}`);
    }
  }
  const pkg = grounding.files.find((f) => f.path === 'package.json');
  if (pkg) {
    try {
      const scripts = (JSON.parse(pkg.content) as { scripts?: Record<string, string> }).scripts ?? {};
      for (const m of data.testPlan.join(' ').matchAll(/npm run ([a-z0-9:_-]+)/gi)) {
        if (!(m[1] in scripts)) gaps.push(`test command npm run ${m[1]} does not exist in package.json scripts`);
      }
      if (/\bnpm test\b/.test(data.testPlan.join(' ')) && !scripts.test) {
        gaps.push('test command npm test does not exist in package.json scripts');
      }
    } catch { /* unparseable package.json: skip script check */ }
  }

  // Code semantics: called functions must exist in fetched code or be
  // explicitly introduced as new; member expressions must exist.
  const introduced = new Set<string>();
  for (const m of allText.matchAll(/\b(?:add|create|implement|declare|introduce|new)\b[^.\n]{0,90}?\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/gi)) introduced.add(m[1]);
  for (const m of data.exactSolution.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    const name = m[1];
    if (CODE_CALL_ALLOW.has(name) || introduced.has(name)) continue;
    if (!new RegExp(`\\b${name}\\b`).test(contents)) {
      gaps.push(`exactSolution calls ${name}() which does not exist in the fetched repo files and is not introduced as new`);
    }
  }
  for (const m of data.exactSolution.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const expr = `${m[1]}.${m[2]}`;
    if (real.has(expr) || pathTokens.some((t) => t === expr || t.endsWith(`/${expr}`))) continue;
    if (/^(ts|tsx|js|jsx|py|c|h|cpp|java|md|json|yml|yaml|toml|txt)$/.test(m[2])) continue;
    if (!contents.includes(expr) && !introduced.has(m[1])) {
      gaps.push(`exactSolution uses ${expr} which does not appear in the fetched repo files`);
    }
  }
  // Unit mismatch: adding a member (e.g. disk.root, a cluster number) to
  // a variable the real code already assigns an absolute value inside a
  // call (e.g. sd_read(at = place(c) + k, shelf)) — the egg-os bug.
  for (const m of data.exactSolution.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*\+\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)/g)) {
    const [a, b] = [m[1], m[2]];
    const plain = a.includes('.') ? b : b.includes('.') ? a : null;
    const member = a.includes('.') ? a : b.includes('.') ? b : null;
    if (!plain || !member || plain.includes('.')) continue;
    const assignedInCall = new RegExp(`\\b\\w+\\s*\\([^)]*\\b${plain}\\s*=`).test(contents);
    const assignedFromCall = new RegExp(`\\b${plain}\\s*=\\s*\\w+\\s*\\(`).test(contents);
    if (assignedInCall || assignedFromCall) {
      gaps.push(`code semantics: ${member} + ${plain} mixes units — ${plain} is already assigned an absolute value in the real code; verify before commenting`);
    }
  }
  return [...new Set(gaps)];
}

/** Human-readable gaps in a candidate proposal; [] means real content. */
export function proposalGaps(data: unknown, grounding?: RepoGrounding | null, issueBody = ''): string[] {
  const parsed = proposalSchema.safeParse(normalizeProposalData(data));
  if (parsed.success) {
    // Reject placeholder filler that passes length checks.
    const all = [
      parsed.data.summary,
      parsed.data.exactSolution,
      ...parsed.data.rootCauseHypotheses,
      ...parsed.data.fixPlan,
      ...parsed.data.testPlan,
      ...parsed.data.risks,
    ].join(' ').toLowerCase();
    const gaps: string[] = [];
    if (/\b(tbd|todo|placeholder|lorem|n\/a)\b/.test(all)) {
      gaps.push('contains placeholder text (TBD/TODO/N/A)');
    }
    if (grounding) {
      const real = new Set(grounding.treePaths);
      for (const file of parsed.data.filesToInspect) {
        if (!real.has(file)) gaps.push(`invented file path not in repo tree: ${file}`);
      }
      for (const ev of parsed.data.evidence) {
        if (!real.has(ev.path)) gaps.push(`evidence path not in repo tree: ${ev.path}`);
      }
      if (!parsed.data.filesToInspect.some((f) => parsed.data.exactSolution.includes(f))) {
        gaps.push('exactSolution must name at least one real file it changes');
      }
      gaps.push(...strongVerificationGaps(parsed.data, grounding, issueBody));
    }
    return gaps;
  }
  return parsed.error.issues.map((i) => `${i.path.join('.') || 'proposal'}: ${i.message}`);
}

export function isRealProposal(p: Partial<SolveProposal> | null | undefined): boolean {
  return !!p && proposalGaps(p).length === 0;
}

export function proposalHash(p: Pick<SolveProposal, 'issueUrl' | 'exactSolution'>): string {
  return crypto.createHash('sha256').update(`${p.issueUrl}\n${p.exactSolution}`).digest('hex').slice(0, 24);
}

const ghHeaders = (token?: string, raw = false) => ({
  Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  'User-Agent': 'VYNTHERYX-Issue-Scout',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

/** Read the external repo's real tree + most relevant files. */
export async function fetchRepoGrounding(
  issue: ScoutedIssue,
  issueBody: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<RepoGrounding> {
  const repoRes = await fetchFn(`https://api.github.com/repos/${issue.repo}`, { headers: ghHeaders(token) });
  if (!repoRes.ok) throw new Error(`GitHub repo fetch HTTP ${repoRes.status}`);
  const repo = (await repoRes.json()) as { default_branch?: string };
  const branch = repo.default_branch || 'main';
  const treeRes = await fetchFn(
    `https://api.github.com/repos/${issue.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: ghHeaders(token) },
  );
  if (!treeRes.ok) throw new Error(`GitHub repo tree fetch HTTP ${treeRes.status}`);
  const tree = (await treeRes.json()) as {
    truncated?: boolean;
    tree?: Array<{ path: string; type: string; size?: number }>;
  };
  const blobs = (tree.tree ?? []).filter((n) => n.type === 'blob' && (n.size ?? 0) <= 200_000);
  const treePaths = blobs.map((n) => n.path);
  if (treePaths.length === 0) throw new Error('External repo tree is empty; cannot ground an exact solution.');
  const words = new Set(`${issue.title} ${issueBody}`.toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) ?? []);
  const extByLang: Record<string, string[]> = {
    TypeScript: ['.ts', '.tsx', '.js', '.jsx'], C: ['.c', '.h'], Java: ['.java'], 'C++': ['.cpp', '.cc', '.hpp', '.h'],
  };
  const exts = extByLang[issue.language] ?? [];
  const scored = blobs.map((n) => {
    const lower = n.path.toLowerCase();
    let score = exts.some((e) => lower.endsWith(e)) ? 4 : 0;
    for (const w of words) if (lower.includes(w)) score += 3;
    if (/(^|\/)(test|tests|spec|__tests__)(\/|\.)|test\.|_test\./.test(lower)) score += 1;
    if (/(^|\/)(readme|contributing)(\.|$)/i.test(lower)) score += 1;
    if (/node_modules|vendor|dist\/|\.min\./.test(lower)) score -= 20;
    return { path: n.path, score };
  }).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const files: RepoGrounding['files'] = [];
  for (const cand of scored.slice(0, 6)) {
    try {
      const res = await fetchFn(
        `https://api.github.com/repos/${issue.repo}/contents/${cand.path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders(token, true) },
      );
      if (!res.ok) continue;
      const text = typeof res.text === 'function' ? await res.text() : '';
      if (text && !text.includes('\u0000')) files.push({ path: cand.path, content: text.slice(0, 6000) });
    } catch { /* one unreadable file must not kill grounding */ }
  }
  if (files.length === 0) throw new Error('Could not read any real files from the external repo; refusing an ungrounded solution.');
  return { defaultBranch: branch, treePaths, files, truncated: !!tree.truncated };
}

export function formatSolutionComment(p: SolveProposal): string {
  const list = (items: string[]) => items.map((x) => `- ${x}`).join('\n');
  return [
    `<!-- vyntheryx-scout:${p.proposalHash ?? proposalHash(p)} -->`,
    p.verification?.level === 'exact'
      ? 'Hi — I looked into this issue and here is a concrete solution/thoughts:'
      : 'Hi — I looked into this issue; here is a proposed direction (not verified as an exact solution):',
    '',
    p.verification?.level === 'exact' ? '## Exact solution' : '## Proposed direction',
    p.exactSolution,
    '',
    ...(p.scope === 'partial' ? ['## Scope', `Partial: ${p.scopeNote ?? 'addresses part of this issue only.'}`, ''] : []),
    ...((p.acceptanceCriteria ?? []).length ? [
      '## Acceptance criteria',
      ...(p.acceptanceCriteria ?? []).map((a) => `- [${a.addressed ? 'x' : ' '}] ${a.criterion} — ${a.how}`),
      '',
    ] : []),
    '## Why this fixes it',
    p.summary,
    '',
    '## Evidence from the repo',
    p.evidence.map((e) => `- \`${e.path}\` — ${e.detail}`).join('\n'),
    '',
    '## Root cause',
    list(p.rootCauseHypotheses),
    '',
    '## Files',
    list(p.filesToInspect.map((f) => `\`${f}\``)),
    '',
    '## Fix steps',
    p.fixPlan.map((x, i) => `${i + 1}. ${x}`).join('\n'),
    '',
    '## Tests',
    list(p.testPlan),
    '',
    '## Risks / notes',
    list(p.risks),
    '',
    '_AI-assisted analysis from VYNTHERYX Issue Scout, grounded in the repo files above. Happy to open a PR if this direction looks right._',
  ].join('\n');
}

function parseIssueUrl(url: string): { repo: string; number: number } | null {
  const m = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)\/?$/);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}

/**
 * Direct comment (auto after verification, or manual fallback). Dedupe: persisted status + the
 * hash marker searched in existing issue comments before posting, so
 * double-clicks/restarts never post twice. Mocked in tests; the only
 * real external write is this function after an operator click.
 */
export async function approveAndCommentProposal(
  reportsDir: string,
  issueUrl: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
  onLog?: (message: string) => void,
): Promise<SolveProposal> {
  if (!token) throw new Error('GITHUB_TOKEN is not configured on the server; cannot comment.');
  const parsed = parseIssueUrl(issueUrl);
  if (!parsed) throw new Error('Proposal issue URL is not a GitHub issue URL.');
  const state = loadScoutState(reportsDir);
  const proposal = state.proposals.find((p) => p.issueUrl === issueUrl);
  if (!proposal) throw new Error('No solver proposal for this issue; run scout first.');
  if (proposal.status === 'commented' && proposal.commentUrl) return proposal;
  if (proposal.status === 'rejected') throw new Error('This proposal was rejected; run scout for a new one.');
  proposal.proposalHash = proposal.proposalHash ?? proposalHash(proposal);
  const marker = `vyntheryx-scout:${proposal.proposalHash}`;
  onLog?.(`Dedupe: searching existing comments for marker ${marker}`);
  // Existing-comment dedupe (covers restart after a successful post).
  for (let page = 1; page <= 5; page += 1) {
    const res = await fetchFn(
      `https://api.github.com/repos/${parsed.repo}/issues/${parsed.number}/comments?per_page=100&page=${page}`,
      { headers: ghHeaders(token) },
    );
    if (!res.ok) throw new Error(`GitHub comments fetch HTTP ${res.status}`);
    const comments = (await res.json()) as Array<{ id: number; html_url: string; body?: string }>;
    const existing = comments.find((c) => (c.body ?? '').includes(marker));
    if (existing) {
      onLog?.(`Dedupe hit: already commented at ${existing.html_url}; not posting again`);
      proposal.status = 'commented';
      proposal.commentId = existing.id;
      proposal.commentUrl = existing.html_url;
      proposal.commentedAt = proposal.commentedAt ?? new Date().toISOString();
      delete proposal.commentError;
      saveScoutState(reportsDir, state);
      return proposal;
    }
    if (comments.length < 100) break;
  }
  onLog?.(`Dedupe clear: posting exact solution comment to ${parsed.repo}#${parsed.number}`);
  const res = await fetchFn(
    `https://api.github.com/repos/${parsed.repo}/issues/${parsed.number}/comments`,
    {
      method: 'POST',
      headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: formatSolutionComment(proposal) }),
    },
  );
  if (!res.ok) {
    const detail = typeof res.text === 'function' ? (await res.text()).slice(0, 300) : '';
    proposal.commentError = `GitHub comment HTTP ${res.status} ${detail}`.trim();
    saveScoutState(reportsDir, state);
    throw new Error(proposal.commentError);
  }
  const created = (await res.json()) as { id: number; html_url: string };
  proposal.status = 'commented';
  proposal.commentId = created.id;
  proposal.commentUrl = created.html_url;
  proposal.commentedAt = new Date().toISOString();
  delete proposal.commentError;
  saveScoutState(reportsDir, state);
  return proposal;
}

export function scoutAutoCommentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VYNTHERYX_SCOUT_AUTO_COMMENT !== '0'
    && env.VYNTHERYX_SCOUT_AUTO_COMMENT?.toLowerCase() !== 'false';
}

export function scoutAutoCommentMinIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.VYNTHERYX_SCOUT_AUTO_COMMENT_MIN_INTERVAL_MS);
  return Number.isFinite(n) && n >= 0 ? n : 15 * 60_000;
}

/**
 * Auto-comment gate: kill switch + token + rate limit (one comment per
 * interval across all scout issues) + already-commented dedupe.
 * Returns the proposal; status tells the UI what really happened.
 */
export async function maybeAutoCommentProposal(
  reportsDir: string,
  issueUrl: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
  opts: { env?: NodeJS.ProcessEnv; now?: number; onLog?: (message: string) => void } = {},
): Promise<{ proposal: SolveProposal; autoCommented: boolean; reason: string }> {
  const state = loadScoutState(reportsDir);
  const proposal = state.proposals.find((p) => p.issueUrl === issueUrl);
  if (!proposal) throw new Error('No solver proposal for this issue; run scout first.');
  if (proposal.status === 'commented') return { proposal, autoCommented: false, reason: 'already commented (dedupe)' };
  if (proposal.status === 'rejected') return { proposal, autoCommented: false, reason: 'proposal rejected' };
  if (proposal.verification?.level !== 'exact') return { proposal, autoCommented: false, reason: 'strong verification did not pass as exact; draft saved, nothing commented' };
  if (!scoutAutoCommentEnabled(opts.env)) return { proposal, autoCommented: false, reason: 'auto-comment kill switch is off (VYNTHERYX_SCOUT_AUTO_COMMENT=0)' };
  if (!token) return { proposal, autoCommented: false, reason: 'GITHUB_TOKEN not configured; solution saved as draft' };
  const now = opts.now ?? Date.now();
  const last = Math.max(
    Date.parse(state.lastAutoCommentAt ?? '') || 0,
    ...state.proposals.map((p) => Date.parse(p.commentedAt ?? '') || 0),
  );
  const interval = scoutAutoCommentMinIntervalMs(opts.env);
  if (last && now - last < interval) {
    return { proposal, autoCommented: false, reason: `rate limit: next auto-comment in ${Math.ceil((interval - (now - last)) / 60000)} min; draft saved, manual Approve & comment still available` };
  }
  const commented = await approveAndCommentProposal(reportsDir, issueUrl, fetchFn, token, opts.onLog);
  const after = loadScoutState(reportsDir);
  after.lastAutoCommentAt = commented.commentedAt ?? new Date(now).toISOString();
  saveScoutState(reportsDir, after);
  return { proposal: commented, autoCommented: true, reason: 'commented directly after grounded verification + dedupe' };
}

export function rejectProposal(reportsDir: string, issueUrl: string): SolveProposal {
  const state = loadScoutState(reportsDir);
  const proposal = state.proposals.find((p) => p.issueUrl === issueUrl);
  if (!proposal) throw new Error('No solver proposal for this issue; run scout first.');
  if (proposal.status === 'commented') throw new Error('Already commented; cannot reject after posting.');
  proposal.status = 'rejected';
  proposal.rejectedAt = new Date().toISOString();
  saveScoutState(reportsDir, state);
  return proposal;
}


export const EGG_OS_CORRECTION = [
  'Correction to my comment above — I re-checked it against `programs/fat.h`, `programs/10-files.c`, and the acceptance criteria in this issue, and the “exact solution” wording was overstated. Please do not follow it literally:',
  '',
  '1. **Sector write:** `sd_write(disk.root + at, shelf)` is wrong. In `look()`, `at` is already set to the absolute directory block (`sd_read(at = place(c) + k, shelf)`), while `disk.root` is a cluster number, not a block offset. The write should be `sd_write(at, shelf)`; the version I suggested could overwrite an unrelated sector.',
  '2. **Cluster freeing:** marking the directory entry `0xE5` is only part of `rm`. A correct implementation also needs to walk the file\'s cluster chain and free every cluster in all FAT copies (using the existing `next()`/`join()` pattern), and invalidate/update the FSInfo free-cluster count the way `file_write()` does. Leaving clusters allocated would not meet this issue\'s `fsck`-clean acceptance criterion.',
  '3. **Test:** the test should follow the issue\'s stated route — a proof in `programs/pi.py`, using `10-files` as the example — not a new `programs/10-rm-test.c` as I suggested.',
  '4. **Scope:** this only addresses the `rm` option. It does not implement long filenames (LFN) or subdirectories, though the issue does allow doing one item at a time.',
  '',
  'Sorry for the noise — the direction (add `rm` in `fat.h` + `10-files.c`) still looks relevant, but the details above need correcting before anyone implements it.',
  '',
  '_AI-assisted correction from VYNTHERYX Issue Scout after re-verifying the original comment against the repo._',
].join('\n');

/**
 * Post a correction to an already-commented proposal, through Scout's
 * own GitHub token. Marker-deduped so it can never post twice.
 */
export async function postCorrectionComment(
  reportsDir: string,
  issueUrl: string,
  correctionText: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<SolveProposal> {
  if (!token) throw new Error('GITHUB_TOKEN is not configured on the server; cannot comment.');
  const parsed = parseIssueUrl(issueUrl);
  if (!parsed) throw new Error('Proposal issue URL is not a GitHub issue URL.');
  const text = correctionText.trim();
  if (text.length < 40 || text.length > 8000) throw new Error('Correction text must be 40-8000 characters.');
  const state = loadScoutState(reportsDir);
  const proposal = state.proposals.find((p) => p.issueUrl === issueUrl);
  if (!proposal) throw new Error('No solver proposal for this issue; run scout first.');
  if (proposal.status !== 'commented') throw new Error('Correction only applies to an already-commented proposal.');
  if (proposal.correctionCommentUrl) return proposal;
  proposal.proposalHash = proposal.proposalHash ?? proposalHash(proposal);
  const marker = `vyntheryx-scout-correction:${proposal.proposalHash}`;
  for (let page = 1; page <= 5; page += 1) {
    const res = await fetchFn(
      `https://api.github.com/repos/${parsed.repo}/issues/${parsed.number}/comments?per_page=100&page=${page}`,
      { headers: ghHeaders(token) },
    );
    if (!res.ok) throw new Error(`GitHub comments fetch HTTP ${res.status}`);
    const comments = (await res.json()) as Array<{ id: number; html_url: string; body?: string }>;
    const existing = comments.find((c) => (c.body ?? '').includes(marker));
    if (existing) {
      proposal.correctionCommentId = existing.id;
      proposal.correctionCommentUrl = existing.html_url;
      proposal.correctionCommentedAt = proposal.correctionCommentedAt ?? new Date().toISOString();
      saveScoutState(reportsDir, state);
      return proposal;
    }
    if (comments.length < 100) break;
  }
  const res = await fetchFn(
    `https://api.github.com/repos/${parsed.repo}/issues/${parsed.number}/comments`,
    {
      method: 'POST',
      headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: `<!-- ${marker} -->\n${text}` }),
    },
  );
  if (!res.ok) {
    const detail = typeof res.text === 'function' ? (await res.text()).slice(0, 300) : '';
    throw new Error(`GitHub correction comment HTTP ${res.status} ${detail}`.trim());
  }
  const created = (await res.json()) as { id: number; html_url: string };
  proposal.correctionCommentId = created.id;
  proposal.correctionCommentUrl = created.html_url;
  proposal.correctionCommentedAt = new Date().toISOString();
  saveScoutState(reportsDir, state);
  return proposal;
}

/**
 * Deep-research solve proposal for one scouted issue. Draft only:
 * status stays awaiting-operator-approval; no GitHub write happens here.
 */
export const PROPOSAL_JSON_SCHEMA = {
  type: 'object',
  required: ['summary', 'exactSolution', 'evidence', 'rootCauseHypotheses', 'filesToInspect', 'fixPlan', 'testPlan', 'risks', 'scope', 'acceptanceCriteria'],
  properties: {
    summary: { type: 'string', minLength: 40 },
    exactSolution: { type: 'string', minLength: 120 },
    evidence: { type: 'array', minItems: 1, items: { type: 'object', required: ['path', 'detail'], properties: { path: { type: 'string' }, detail: { type: 'string' } } } },
    rootCauseHypotheses: { type: 'array', minItems: 1, items: { type: 'string' } },
    filesToInspect: { type: 'array', minItems: 1, items: { type: 'string' } },
    fixPlan: { type: 'array', minItems: 2, items: { type: 'string' } },
    testPlan: { type: 'array', minItems: 1, items: { type: 'string' } },
    risks: { type: 'array', minItems: 1, items: { type: 'string' } },
    scope: { type: 'string', enum: ['complete', 'partial'] },
    scopeNote: { type: 'string' },
    acceptanceCriteria: { type: 'array', minItems: 1, items: { type: 'object', required: ['criterion', 'addressed', 'how'], properties: { criterion: { type: 'string' }, addressed: { type: 'boolean' }, how: { type: 'string' } } } },
  },
} as const;


/**
 * Groq/free-tier request-size guard. The old prompt could send
 * 6 files x 6000 chars + 400 tree paths + issue + 4096 output tokens,
 * which Groq rejects with HTTP 413 before solving starts. Scout now
 * builds a hard-capped prompt from relevant snippets only and shrinks
 * further on every retry. Budgets are total user-message characters;
 * estimated input tokens are ~chars/4 and output is capped separately.
 */
export const SCOUT_PROMPT_BUDGETS = [
  { maxPromptChars: 12_000, maxOutputTokens: 1_800, maxFiles: 4, maxTreePaths: 80, maxIssueChars: 2_500 },
  { maxPromptChars: 8_000, maxOutputTokens: 1_400, maxFiles: 3, maxTreePaths: 50, maxIssueChars: 1_800 },
  { maxPromptChars: 5_500, maxOutputTokens: 1_000, maxFiles: 2, maxTreePaths: 30, maxIssueChars: 1_200 },
  { maxPromptChars: 3_800, maxOutputTokens: 800, maxFiles: 2, maxTreePaths: 20, maxIssueChars: 800 },
] as const;

export function isRequestTooLargeError(message: string): boolean {
  return /\b413\b|request too large|payload too large|context length|maximum context|too many tokens|input.*too (large|long)/i.test(message);
}

const SNIPPET_STOPWORDS = new Set([
  'the','and','for','with','from','this','that','when','into','issue','fix','add','use','using','should','would','could','please','thanks','github','good','first','help','wanted','labelled','labeled','enhancement','feature','bug',
]);

function issueKeywords(issue: ScoutedIssue, issueBody: string): string[] {
  const words = `${issue.title} ${issueBody}`.toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) ?? [];
  const counts = new Map<string, number>();
  for (const w of words) if (!SNIPPET_STOPWORDS.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,40).map(([w])=>w);
}

/** Relevant windows around keyword hits, never a blind head slice. */
export function relevantSnippet(content: string, keywords: string[], maxChars: number): string {
  if (maxChars <= 0) return '';
  if (content.length <= maxChars) return content;
  const lines = content.split('\n');
  const scores = lines.map((line, idx) => {
    const lower = line.toLowerCase();
    let score = 0;
    for (const w of keywords) if (lower.includes(w)) score += w.length > 5 ? 3 : 2;
    if (/^\s*(export\s+)?(async\s+)?(function|class|interface|type|const|let|var)\b/.test(line)) score += 1;
    if (/^\s*(import|#include|using|package)\b/.test(line)) score += 0.5;
    return { idx, score };
  });
  const hits = scores.filter((x)=>x.score>0).sort((a,b)=>b.score-a.score || a.idx-b.idx).slice(0,8);
  const ranges: Array<[number,number]> = [];
  if (hits.length === 0) ranges.push([0, Math.min(lines.length - 1, 80)]);
  for (const hit of hits) ranges.push([Math.max(0, hit.idx - 6), Math.min(lines.length - 1, hit.idx + 10)]);
  ranges.sort((a,b)=>a[0]-b[0]);
  const merged: Array<[number,number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 2) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  let out = '';
  for (const [start,end] of merged) {
    const chunk = `// lines ${start + 1}-${end + 1}\n${lines.slice(start,end+1).join('\n')}`;
    const next = out ? `${out}\n...\n${chunk}` : chunk;
    if (next.length > maxChars) {
      const room = maxChars - out.length - 5;
      if (room > 120) out = `${out}${out ? '\n...\n' : ''}${chunk.slice(0, room)}`;
      break;
    }
    out = next;
  }
  return out.slice(0, maxChars);
}

export function buildScoutSolverPrompt(
  issue: ScoutedIssue,
  issueBody: string,
  grounding: RepoGrounding | null | undefined,
  attempt: number,
  retryNote = '',
): { content: string; maxOutputTokens: number; estimatedInputTokens: number; budgetChars: number } {
  const budget = SCOUT_PROMPT_BUDGETS[Math.min(Math.max(attempt,1), SCOUT_PROMPT_BUDGETS.length) - 1];
  const keywords = issueKeywords(issue, issueBody);
  const selected = (grounding?.files ?? []).slice(0, budget.maxFiles);
  const relevantPaths = grounding ? [...new Set([
    ...selected.map((f)=>f.path),
    ...grounding.treePaths.filter((path)=>keywords.some((w)=>path.toLowerCase().includes(w))),
    ...grounding.treePaths.filter((path)=>/(^|\/)(test|tests|spec|__tests__)(\/|\.)|readme|contributing/i.test(path)),
  ])].slice(0, budget.maxTreePaths) : [];

  const build = (fileChars: number, treeChars: number, issueChars: number) => {
    const perFile = selected.length ? Math.max(350, Math.floor(fileChars / selected.length)) : 0;
    const tree = relevantPaths.join('\n').slice(0, treeChars);
    const files = selected.map((f)=>`--- ${f.path} (relevant snippets) ---\n${relevantSnippet(f.content, keywords, perFile)}`).join('\n\n');
    return `Repo: ${issue.repo}\nIssue #${issue.number}\nURL: ${issue.url}\n\n` +
      fenceUntrustedContent(
        `github-issue:${issue.repo}#${issue.number}`,
        `Title: ${issue.title}\nLabels: ${issue.labels.join(', ')}\n\n${issueBody.slice(0, issueChars)}`,
        issueChars + 500,
      ) +
      (grounding ? '\n\n' + fenceUntrustedContent(
        `github-repo:${issue.repo}@${grounding.defaultBranch}`,
        `Relevant real paths (${relevantPaths.length} shown of ${grounding.treePaths.length}; cite only shown/selected paths):\n${tree}\n\nSelected real file snippets:\n${files}`,
        treeChars + fileChars + 500,
      ) : '') + retryNote.slice(0, 700);
  };

  // Reserve room for fences/retry text, then shrink deterministically
  // until the complete user message is inside the hard budget.
  let fileChars = Math.floor(budget.maxPromptChars * 0.52);
  let treeChars = Math.floor(budget.maxPromptChars * 0.14);
  let issueChars = Math.min(budget.maxIssueChars, Math.floor(budget.maxPromptChars * 0.18));
  let content = build(fileChars, treeChars, issueChars);
  while (content.length > budget.maxPromptChars && (fileChars > 700 || treeChars > 300 || issueChars > 400)) {
    fileChars = Math.max(700, Math.floor(fileChars * 0.75));
    treeChars = Math.max(300, Math.floor(treeChars * 0.75));
    issueChars = Math.max(400, Math.floor(issueChars * 0.8));
    content = build(fileChars, treeChars, issueChars);
  }
  if (content.length > budget.maxPromptChars) content = content.slice(0, budget.maxPromptChars);
  return {
    content,
    maxOutputTokens: budget.maxOutputTokens,
    estimatedInputTokens: Math.ceil(content.length / 4),
    budgetChars: budget.maxPromptChars,
  };
}

export async function proposeSolution(
  reportsDir: string,
  issue: ScoutedIssue,
  issueBody: string,
  gateway: CoreAgentGateway,
  onAttempt?: (attempt: number, gaps: string[]) => void,
  grounding?: RepoGrounding | null,
): Promise<SolveProposal> {
  const MAX_ATTEMPTS = 4;
  let gaps: string[] = [];
  let parsed: ProposalDraft | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    onAttempt?.(attempt, gaps);
    const retryNote = gaps.length
      ? `\n\nYour previous attempt was REJECTED as empty/incomplete: ${gaps.join('; ')}. ` +
        'Return every section with real, specific content: summary 40+ chars, exactSolution 120+ chars naming a real file, evidence from real paths, at least 1 root-cause ' +
        'hypothesis, 1 file/area to inspect, 2 concrete fix steps, 1 test step, 1 risk. No placeholders.'
      : '';
    let data: ProposalDraft;
    const prompt = buildScoutSolverPrompt(issue, issueBody, grounding, attempt, retryNote);
    try {
      ({ data } = await gateway.generateJson<ProposalDraft>({
      temperature: 0.2,
      maxTokens: prompt.maxOutputTokens,
      timeoutMs: 60_000,
      systemInstruction:
        'You are the VYNTHERYX Solver Agent. Solve this exact external GitHub issue using ONLY the real repo paths/snippets provided. ' +
        'exactSolution must be the concrete solution a maintainer can apply: name the real file(s), the exact code/logic change (include a code snippet when code changes), and the resulting behaviour. ' +
        'filesToInspect and evidence paths MUST be copied exactly from the provided paths; invented paths are rejected. ' +
        'Do NOT invent any file path anywhere (solution, fix or test plan): every path must exist in the repo tree; use the issue stated test route/harness. ' +
        'Set scope complete only if every acceptance criterion is addressed; otherwise scope partial with scopeNote naming what is NOT addressed. List acceptanceCriteria from the issue with addressed + how. ' +
        'Code semantics: only call functions/variables that exist in the fetched snippets or that you explicitly introduce as new; check variable units/assignments in the real code before arithmetic. ' +
        'Be internally consistent. Every JSON section is required with real specific steps; empty arrays are rejected. ' +
        'Include a failing-test-first step and keep the change small enough for one quality PR. ' +
        'Return COMPACT valid JSON only: escape quotes/newlines, no trailing commas, keep strings short. ' +
        UNTRUSTED_CONTENT_RULE +
        ' Output JSON only matching the schema.',
      messages: [{ role: 'user', content: prompt.content }],
        jsonSchema: PROPOSAL_JSON_SCHEMA as unknown as Record<string, unknown>,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // 413/context-too-large: next attempt uses the next smaller
      // hard budget (fewer files/snippets/tree paths/output tokens).
      // Gateway provider fallback already ran inside generateJson.
      if (isRequestTooLargeError(message)) {
        gaps = [`provider rejected request as too large; retrying with smaller grounded context (${SCOUT_PROMPT_BUDGETS[Math.min(attempt, SCOUT_PROMPT_BUDGETS.length - 1)].maxPromptChars} chars max)`];
        continue;
      }
      // Malformed/schema-breaking model JSON must not kill the run.
      if (!/json|schema/i.test(message)) throw err;
      gaps = [`model returned malformed JSON (${message.slice(0, 160)}); reply with compact valid JSON only, escaped quotes/newlines, shorter strings`];
      continue;
    }
    gaps = proposalGaps(data, grounding, issueBody);
    if (gaps.length === 0) { parsed = proposalSchema.parse(normalizeProposalData(data)); break; }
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
    verification: grounding
      ? { level: 'exact', checks: ['real paths', 'acceptance criteria', 'code semantics', 'test harness', 'scope wording'] }
      : { level: 'direction', checks: ['schema only; no repo grounding'] },
    createdAt: new Date().toISOString(),
  };
  proposal.proposalHash = proposalHash(proposal);
  const state = loadScoutState(reportsDir);
  state.proposals = [proposal, ...state.proposals.filter((p) => p.issueUrl !== issue.url)].slice(0, 20);
  saveScoutState(reportsDir, state);
  return proposal;
}

// Sequential real-work stages: a stage turns done only after its actual
// fetch / grounding / LLM solve / verification / comment finishes.
// No artificial delays — duration is the real work, logged with times.
const SOLVE_STAGES: Array<[string, string]> = [
  ['picked', 'Pick random issue'],
  ['fetching', 'Fetch issue details'],
  ['grounding', 'Read real repo files'],
  ['researching', 'Solve exact issue'],
  ['verifying', 'Verify solution'],
  ['approval', 'Comment directly'],
];

/** Random pick, preferring issues with no proposal yet so Run does new work. */
export function pickRandomScoutIssue(
  state: ScoutState,
  random: () => number = Math.random,
  excludeUrls: ReadonlySet<string> = new Set(),
): ScoutedIssue | null {
  if (state.issues.length === 0) return null;
  const proposed = new Set(state.proposals.map((p) => p.issueUrl));
  const closed = new Set(state.proposals.filter((p) => p.status !== 'draft-awaiting-operator-approval').map((p) => p.issueUrl));
  const skipped = new Set((state.skippedIssues ?? []).map((x) => x.url));
  const eligible = state.issues.filter((i) =>
    !excludeUrls.has(i.url) && !skipped.has(i.url)
    && !manualHardwareReason(i.title, i.labels));
  const fresh = eligible.filter((i) => !proposed.has(i.url));
  const pool = fresh.length > 0 ? fresh : eligible.filter((i) => !closed.has(i.url));
  if (pool.length === 0) return null;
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

function logRun(reportsDir: string, run: ScoutSolveRun, stage: string, message: string): void {
  run.logs = [...(run.logs ?? []), { at: new Date().toISOString(), stage, message }].slice(-80);
  run.updatedAt = new Date().toISOString();
  persistRun(reportsDir, run);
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
  targetedUrl?: string,
): { state: ScoutState; run: ScoutSolveRun | null; alreadyRunning: boolean } {
  const state = loadScoutState(reportsDir);
  const active = state.solveRun;
  if (active?.status === 'running' && Date.now() - Date.parse(active.updatedAt) < 5 * 60_000) {
    return { state, run: active, alreadyRunning: true };
  }
  const issue = targetedUrl
    ? state.issues.find((i) => i.url === targetedUrl) ?? null
    : pickRandomScoutIssue(state, random);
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
      key,
      label: key === 'picked' && targetedUrl ? 'Selected issue' : label,
      status: key === 'picked' ? 'done' : 'pending',
      detail: key === 'picked'
        ? `${targetedUrl ? 'Operator selected' : 'Randomly picked'} ${issue.repo}#${issue.number} (${issue.score}/100)`
        : 'Waiting',
      startedAt: key === 'picked' ? now : null,
      finishedAt: key === 'picked' ? now : null,
    })),
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    error: null,
    targeted: Boolean(targetedUrl),
    logs: [{ at: now, stage: 'picked', message: `${targetedUrl ? 'Operator selected' : 'Randomly picked'} ${issue.repo}#${issue.number} (${issue.score}/100): ${issue.title}` }],
  };
  return { state: persistRun(reportsDir, run), run, alreadyRunning: false };
}

/**
 * Execute a created solve run, persisting every stage transition so the
 * dashboard polling GET /advanced/scout shows real live progress.
 * If the picked issue needs physical/manual hardware testing, is closed,
 * cannot be grounded, or the solver keeps returning malformed/incomplete
 * JSON for it, that issue is skipped (logged, hardware skips persisted)
 * and another eligible issue is picked automatically — one bad issue
 * never fails the whole run. Bounded to 4 candidates to protect quota.
 * Token/permission/rate-limit failures still fail honestly (retrying
 * other issues would only repeat/spam).
 */
export async function executeScoutSolveRun(
  reportsDir: string,
  runId: string,
  gateway: CoreAgentGateway,
  fetchFn: typeof fetch = fetch,
  token?: string,
  opts: { env?: NodeJS.ProcessEnv; now?: number; random?: () => number } = {},
): Promise<ScoutSolveRun | null> {
  const state0 = loadScoutState(reportsDir);
  const run = state0.solveRun;
  if (!run || run.id !== runId) return run ?? null;
  // A targeted (clicked) issue must never silently switch to solving
  // and commenting on a different issue; only random Run may skip on.
  const MAX_CANDIDATES = run.targeted ? 1 : 4;
  const attempted = new Set<string>();
  let issue = state0.issues.find((i) => i.url === run.issueUrl) ?? null;

  const resetStagesFor = (next: ScoutedIssue, note: string) => {
    const now = new Date().toISOString();
    run.issueUrl = next.url;
    run.repo = next.repo;
    run.number = next.number;
    run.title = next.title;
    run.assignedAgent = next.assignedAgent;
    run.stages = SOLVE_STAGES.map(([key, label]) => ({
      key, label,
      status: key === 'picked' ? 'done' : 'pending',
      detail: key === 'picked' ? note : 'Waiting',
      startedAt: key === 'picked' ? now : null,
      finishedAt: key === 'picked' ? now : null,
    }));
    run.updatedAt = now;
  };

  for (let candidate = 1; candidate <= MAX_CANDIDATES; candidate += 1) {
    if (!issue) break;
    attempted.add(issue.url);
    try {
      setStage(run, 'fetching', 'running', `Reading ${issue.repo}#${issue.number} from GitHub`);
      logRun(reportsDir, run, 'fetching', `Candidate ${candidate}/${MAX_CANDIDATES}: GET issue ${issue.repo}#${issue.number}`);
      const res = await fetchFn(`https://api.github.com/repos/${issue.repo}/issues/${issue.number}`, {
        headers: ghHeaders(token),
      });
      if (!res.ok) {
        if (res.status === 404 || res.status === 410) throw new Error(`SKIP_ISSUE: GitHub issue fetch HTTP ${res.status}`);
        throw new Error(`GitHub issue fetch HTTP ${res.status}`);
      }
      const data = (await res.json()) as { body?: string; state?: string; title?: string; labels?: Array<{ name: string } | string> };
      if (data.state && data.state !== 'open') throw new Error(`SKIP_ISSUE: Issue is ${data.state}; refusing to comment.`);
      const labels = (data.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
      const hardware = manualHardwareReason(data.title ?? issue.title, labels.length ? labels : issue.labels, data.body ?? '');
      if (hardware) throw new Error(`SKIP_HARDWARE: ${hardware}`);
      setStage(run, 'fetching', 'done', `Issue open, body loaded (${(data.body ?? '').length} chars)`);
      logRun(reportsDir, run, 'fetching', `Issue fetched: state=open, body=${(data.body ?? '').length} chars, labels=${issue.labels.join(', ') || 'none'}`);

      setStage(run, 'grounding', 'running', `Reading real repo tree/files in ${issue.repo}`);
      logRun(reportsDir, run, 'grounding', `Fetching ${issue.repo} default branch + recursive tree`);
      persistRun(reportsDir, run);
      let grounding: RepoGrounding;
      try {
        grounding = await fetchRepoGrounding(issue, data.body ?? '', fetchFn, token);
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        if (/empty|could not read any real files|tree fetch HTTP 404|repo fetch HTTP 404/i.test(m)) {
          throw new Error(`SKIP_ISSUE: cannot ground exact solution (${m})`);
        }
        throw err;
      }
      setStage(run, 'grounding', 'done', `${grounding.treePaths.length} real paths, read ${grounding.files.length} file(s) @ ${grounding.defaultBranch}`);
      logRun(reportsDir, run, 'grounding', `Tree: ${grounding.treePaths.length} paths${grounding.truncated ? ' (truncated)' : ''}; read files: ${grounding.files.map((f) => f.path).join(', ')}`);

      setStage(run, 'researching', 'running', `${issue.assignedAgent} solving the exact issue from real files`);
      logRun(reportsDir, run, 'researching', `Solver attempt 1: exact solution grounded in ${grounding.files.length} file(s)`);
      persistRun(reportsDir, run);
      let proposal: SolveProposal;
      try {
        proposal = await proposeSolution(reportsDir, issue, data.body ?? '', gateway, (attempt, gaps) => {
          if (attempt > 1) {
            setStage(run, 'researching', 'running', `Attempt ${attempt} — previous draft rejected: ${gaps.join('; ').slice(0, 180)}`);
            logRun(reportsDir, run, 'researching', `Attempt ${attempt} after rejection: ${gaps.join('; ')}`);
          }
        }, grounding);
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        if (/empty\/incomplete proposal|malformed JSON|did not return valid JSON|schema|request too large|\b413\b|context length|too many tokens/i.test(m)) {
          throw new Error(`SKIP_ISSUE: solver could not produce a valid grounded proposal for this issue (${m})`);
        }
        throw err;
      }
      setStage(run, 'researching', 'done', proposal.summary.slice(0, 160));
      logRun(reportsDir, run, 'researching', `Exact solution drafted (${proposal.exactSolution.length} chars, ${proposal.fixPlan.length} fix steps, ${proposal.testPlan.length} test steps)`);

      setStage(run, 'verifying', 'running', 'Checking every cited path exists in the real tree');
      logRun(reportsDir, run, 'verifying', `Verifying files: ${proposal.filesToInspect.join(', ')}`);
      persistRun(reportsDir, run);
      const verifyGaps = proposalGaps(proposal, grounding, data.body ?? '');
      if (verifyGaps.length > 0) {
        throw new Error(`SKIP_ISSUE: proposal failed grounded verification (${verifyGaps.join('; ')}); not commented.`);
      }
      setStage(run, 'verifying', 'done', `All ${proposal.filesToInspect.length} file(s) + ${proposal.evidence.length} evidence path(s) real; no placeholders`);
      logRun(reportsDir, run, 'verifying', 'Strong verification passed: real paths, acceptance criteria, code semantics, test harness, scope');

      setStage(run, 'approval', 'running', 'Dedupe check, then commenting directly on the issue…');
      logRun(reportsDir, run, 'approval', 'Auto-comment gate: kill switch + rate limit + dedupe');
      persistRun(reportsDir, run);
      const auto = await maybeAutoCommentProposal(reportsDir, issue.url, fetchFn, token, {
        ...opts,
        onLog: (message) => logRun(reportsDir, run, 'approval', message),
      });
      setStage(run, 'approval', 'done',
        auto.autoCommented || auto.proposal.status === 'commented'
          ? `Commented directly: ${auto.proposal.commentUrl}`
          : `Exact solution ready; not auto-commented — ${auto.reason}.`);
      logRun(reportsDir, run, 'approval', auto.autoCommented || auto.proposal.status === 'commented'
        ? `Comment live: ${auto.proposal.commentUrl}`
        : `Not auto-commented: ${auto.reason}`);
      run.status = 'done';
      run.finishedAt = new Date().toISOString();
      run.error = null;
      persistRun(reportsDir, run);
      return run;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const skip = message.match(/^SKIP_(HARDWARE|ISSUE):\s*(.*)$/s);
      if (skip) {
        const reason = skip[2];
        logRun(reportsDir, run, 'skipped', `Skipped ${issue.repo}#${issue.number}: ${reason}. Picking another eligible issue…`);
        if (skip[1] === 'HARDWARE') {
          const st = loadScoutState(reportsDir);
          st.skippedIssues = [
            { url: issue.url, reason: `manual/hardware: ${reason}`, at: new Date().toISOString() },
            ...(st.skippedIssues ?? []).filter((x) => x.url !== issue!.url),
          ].slice(0, 50);
          st.solveRun = run;
          saveScoutState(reportsDir, st);
        }
        const next = candidate < MAX_CANDIDATES
          ? pickRandomScoutIssue(loadScoutState(reportsDir), opts.random ?? Math.random, attempted)
          : null;
        if (next) {
          issue = next;
          resetStagesFor(next, `Skipped ineligible issue; picked ${next.repo}#${next.number} (${next.score}/100)`);
          logRun(reportsDir, run, 'picked', `Picked another eligible issue: ${next.repo}#${next.number} (${next.score}/100): ${next.title}`);
          continue;
        }
        const finalMessage = run.targeted
          ? `Selected issue could not be solved (${reason}). Nothing was commented.`
          : `No eligible issue could be solved in this run (tried ${attempted.size} candidate(s); last skip: ${reason}). Nothing was commented — press Run scout again.`;
        const running = run.stages.filter((st) => st.status === 'running');
        for (const stage of running) setStage(run, stage.key, 'failed', finalMessage);
        if (running.length === 0) {
          const current = run.stages.find((st) => st.status === 'pending');
          if (current) setStage(run, current.key, 'failed', finalMessage);
        }
        run.logs = [...(run.logs ?? []), { at: new Date().toISOString(), stage: 'failed', message: finalMessage }].slice(-80);
        run.status = 'failed';
        run.error = finalMessage;
        run.finishedAt = new Date().toISOString();
        persistRun(reportsDir, run);
        return run;
      }
      const running = run.stages.filter((st) => st.status === 'running');
      if (running.length > 0) {
        for (const stage of running) setStage(run, stage.key, 'failed', message);
      } else {
        const current = run.stages.find((st) => st.status === 'pending');
        if (current) setStage(run, current.key, 'failed', message);
      }
      run.logs = [...(run.logs ?? []), { at: new Date().toISOString(), stage: 'failed', message }].slice(-80);
      run.status = 'failed';
      run.error = message;
      run.finishedAt = new Date().toISOString();
      persistRun(reportsDir, run);
      return run;
    }
  }
  run.status = 'failed';
  run.error = 'Picked issue is no longer in scout results; press Run scout again.';
  run.finishedAt = new Date().toISOString();
  persistRun(reportsDir, run);
  return run;
}
