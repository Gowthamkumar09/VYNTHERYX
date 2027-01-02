import fs from 'node:fs';
import path from 'node:path';
import { textEmbedding } from './patch-ml.js';
import { safeResolveWithin } from '../security/validation.js';
import { checkPatchGuardrails, type PatchFile } from './patch-guardrails.js';

/**
 * Advanced feature pack v1 (2026-12-26): agent debate + voting, codebase
 * memory/RAG, self-healing CI diagnosis, auto test generation, security
 * scanner, PR reviewer, mission control planning, multi-repo health,
 * smart provider routing and release-manager drafts.
 *
 * Design rules shared by all ten: deterministic-first (works with no AI
 * keys), bounded inputs, no secrets in outputs (findings name the pattern,
 * never the value), advisory by default — guardrails + executed tests
 * still decide what ships, and nothing here posts to GitHub by itself.
 * Opt out per feature with VYNTHERYX_<FEATURE>=0 (see ADVANCED_FEATURES).
 */

export const ADVANCED_FEATURES = [
  { id: 'debate', name: 'Agent debate + voting', env: 'VYNTHERYX_DEBATE' },
  { id: 'codebase-memory', name: 'Codebase memory / RAG', env: 'VYNTHERYX_CODEBASE_MEMORY' },
  { id: 'self-healing-ci', name: 'Self-healing CI', env: 'VYNTHERYX_SELF_HEALING_CI' },
  { id: 'auto-tests', name: 'Auto test generation', env: 'VYNTHERYX_AUTO_TESTS' },
  { id: 'security-scanner', name: 'Security scanner', env: 'VYNTHERYX_SECURITY_SCANNER' },
  { id: 'pr-reviewer', name: 'PR reviewer agent', env: 'VYNTHERYX_PR_REVIEWER' },
  { id: 'mission-control', name: 'Mission control', env: 'VYNTHERYX_MISSION_CONTROL' },
  { id: 'multi-repo', name: 'Multi-repo manager', env: 'VYNTHERYX_MULTI_REPO' },
  { id: 'smart-router', name: 'Smart provider router', env: 'VYNTHERYX_SMART_ROUTER' },
  { id: 'release-manager', name: 'Release manager', env: 'VYNTHERYX_RELEASE_MANAGER' },
] as const;
export type AdvancedFeatureId = (typeof ADVANCED_FEATURES)[number]['id'];

export function advancedFeatureEnabled(
  id: AdvancedFeatureId,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.VYNTHERYX_ADVANCED === '0') return false;
  const feature = ADVANCED_FEATURES.find((f) => f.id === id);
  return feature ? env[feature.env] !== '0' : false;
}

export function advancedStatus(env: NodeJS.ProcessEnv = process.env) {
  return ADVANCED_FEATURES.map((f) => ({
    id: f.id,
    name: f.name,
    enabled: advancedFeatureEnabled(f.id, env),
    optOutEnv: `${f.env}=0`,
  }));
}

/** Redact anything that looks like a credential before it reaches a report. */
export function redactAdvancedText(text: string): string {
  return text
    .replace(/\b(gsk|sk|ghp|gho|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*)[^\s"']+/gi, '$1[REDACTED]');
}

// ── 1. Agent debate + voting ─────────────────────────────────────────────

export type DebateVerdict = 'proceed' | 'revise' | 'reject';
export interface DebateVote {
  agent: string;
  verdict: DebateVerdict;
  weight?: number;
  reasons?: string[];
  /** 'llm' = real model verdict; 'deterministic' = rule-based check. */
  source?: 'llm' | 'deterministic';
}
export interface DebateResult {
  decision: DebateVerdict;
  score: number; // -100..100, positive = proceed
  tally: Record<DebateVerdict, number>;
  dissent: string[];
  veto: string | null;
  summary: string;
}

const AGENT_WEIGHTS: Record<string, number> = {
  'security-agent': 1.6,
  'testing-agent': 1.4,
  'software-architect': 1.2,
  'backend-agent': 1.0,
  'research-agent': 0.8,
};

/**
 * Weighted vote over core-agent verdicts. Security holds a veto: a
 * security reject, a critical security finding, or a guardrail failure
 * can never be outvoted into "proceed" — at best it becomes "revise"
 * (one repair retry), matching the Glimmer-judge contract.
 */
export function runDebate(
  votes: DebateVote[],
  signals: {
    guardrailOk?: boolean;
    securityCritical?: boolean;
    judgeScore?: number | null;
    /** Judge score below this forces revise (default 50). */
    judgeThreshold?: number;
  } = {},
): DebateResult {
  const tally: Record<DebateVerdict, number> = { proceed: 0, revise: 0, reject: 0 };
  let weighted = 0;
  let totalWeight = 0;
  const dissent: string[] = [];
  for (const vote of votes) {
    const weight = vote.weight ?? AGENT_WEIGHTS[vote.agent] ?? 1;
    tally[vote.verdict] += weight;
    totalWeight += weight;
    weighted += weight * (vote.verdict === 'proceed' ? 1 : vote.verdict === 'reject' ? -1 : 0);
    if (vote.verdict !== 'proceed') {
      dissent.push(
        `${vote.agent}: ${vote.verdict}${vote.reasons?.length ? ` (${vote.reasons.join('; ')})` : ''}`,
      );
    }
  }
  let score = totalWeight > 0 ? Math.round((weighted / totalWeight) * 100) : 0;
  if (typeof signals.judgeScore === 'number') {
    score = Math.round(score * 0.7 + (signals.judgeScore - 50) * 0.6);
  }
  let veto: string | null = null;
  if (signals.guardrailOk === false) veto = 'patch guardrails failed';
  else if (signals.securityCritical) veto = 'critical security finding';
  else if (votes.some((v) => v.agent === 'security-agent' && v.verdict === 'reject')) {
    veto = 'security agent rejected';
  }
  // Honesty gates: deterministic votes alone are not an agent debate,
  // and a low judge score can never be averaged into "proceed".
  // No LLM signal (no llm vote, no judge) => revise, score capped.
  // Judge below threshold (e.g. 30/100) => revise, never score 100.
  const hasLlmSignal =
    votes.some((v) => v.source === 'llm') ||
    typeof signals.judgeScore === 'number';
  const judgeThreshold = signals.judgeThreshold ?? 50;
  const judgeTooLow =
    typeof signals.judgeScore === 'number' &&
    signals.judgeScore < judgeThreshold;
  if (!hasLlmSignal || judgeTooLow) {
    score = Math.min(score, 24);
    if (!veto) {
      veto = judgeTooLow
        ? `judge score ${signals.judgeScore}/100 below threshold ${judgeThreshold}`
        : 'no LLM signal (deterministic votes only; agents unavailable)';
    }
  }
  let decision: DebateVerdict =
    votes.length === 0 ? 'revise' : score >= 25 ? 'proceed' : score <= -25 ? 'reject' : 'revise';
  if (veto && decision === 'proceed') decision = 'revise';
  if (veto && tally.reject > tally.proceed) decision = 'reject';
  if ((!hasLlmSignal || judgeTooLow) && decision === 'proceed') decision = 'revise';
  return {
    decision,
    score,
    tally,
    dissent,
    veto,
    summary:
      votes.length === 0
        ? 'Debate: no votes cast; defaulting to revise.'
        : `Debate: ${decision} (score ${score}, proceed ${tally.proceed.toFixed(1)} / revise ${tally.revise.toFixed(1)} / reject ${tally.reject.toFixed(1)}${veto ? `, veto: ${veto}` : ''}).`,
  };
}

// ── 2. Codebase memory / RAG (offline hashed embeddings) ─────────────────

export interface CodeChunk {
  path: string;
  startLine: number;
  text: string;
  embedding: number[];
}
export interface CodeSearchHit {
  path: string;
  startLine: number;
  score: number;
  excerpt: string;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function buildCodebaseIndex(
  files: Array<{ path: string; content: string }>,
  chunkLines = 60,
): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  for (const file of files.slice(0, 600)) {
    const lines = file.content.split('\n');
    for (let i = 0; i < lines.length; i += chunkLines) {
      const text = lines.slice(i, i + chunkLines).join('\n');
      if (text.trim().length < 20) continue;
      chunks.push({
        path: file.path,
        startLine: i + 1,
        text,
        embedding: textEmbedding(`${file.path} ${text}`),
      });
      if (chunks.length >= 4000) return chunks;
    }
  }
  return chunks;
}

export function searchCodebase(
  index: CodeChunk[],
  query: string,
  limit = 5,
): CodeSearchHit[] {
  const q = textEmbedding(query);
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
  return index
    .map((chunk) => {
      const lower = chunk.text.toLowerCase();
      const keywordBoost =
        terms.filter((t) => lower.includes(t) || chunk.path.toLowerCase().includes(t)).length *
        0.08;
      return {
        path: chunk.path,
        startLine: chunk.startLine,
        score: Number((cosine(q, chunk.embedding) + keywordBoost).toFixed(4)),
        excerpt: redactAdvancedText(chunk.text.trim().slice(0, 320)),
      };
    })
    .filter((hit) => hit.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(20, limit)));
}

const INDEX_DIRS = ['apps/api/src', 'apps/web/src', 'packages', 'agents', 'docs'];
const INDEX_EXT = /\.(ts|tsx|mjs|js|md|json)$/;

/** Bounded on-disk index of the main repo (never node_modules/.git/dist). */
export function indexRepoFiles(rootDir: string, maxFiles = 400): CodeChunk[] {
  const files: Array<{ path: string; content: string }> = [];
  // VY-008: symlinked files/dirs are never followed or indexed — a link
  // inside the repo must not pull outside content into memory search.
  // Every candidate is re-confined with safeResolveWithin before reading.
  const walk = (relDir: string) => {
    if (files.length >= maxFiles) return;
    let dir: string;
    try {
      dir = safeResolveWithin(rootDir, relDir);
      if (!fs.lstatSync(dir).isDirectory()) return;
    } catch {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile() && INDEX_EXT.test(entry.name)) {
        try {
          const full = safeResolveWithin(rootDir, rel);
          if (fs.lstatSync(full).size > 60_000) continue;
          files.push({ path: rel, content: fs.readFileSync(full, 'utf8') });
        } catch {
          // unreadable/unsafe file: skip, indexing must never abort a run
        }
      }
    }
  };
  for (const dir of INDEX_DIRS) walk(dir);
  return buildCodebaseIndex(files);
}

export interface FailureMemoryEntry {
  ts: string;
  task: string;
  stage: string;
  lesson: string;
  embedding: number[];
}

export function failureMemoryPath(reportsDir: string): string {
  return path.join(reportsDir, 'memory', 'failures.jsonl');
}

export function appendFailureMemory(
  reportsDir: string,
  entry: { task: string; stage: string; lesson: string },
): void {
  try {
    const file = failureMemoryPath(reportsDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const row: FailureMemoryEntry = {
      ts: new Date().toISOString(),
      task: redactAdvancedText(entry.task).slice(0, 200),
      stage: entry.stage.slice(0, 60),
      lesson: redactAdvancedText(entry.lesson).slice(0, 500),
      embedding: textEmbedding(`${entry.task} ${entry.stage} ${entry.lesson}`),
    };
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8');
  } catch {
    // memory must never abort a run
  }
}

export function loadFailureMemory(reportsDir: string): FailureMemoryEntry[] {
  try {
    return fs
      .readFileSync(failureMemoryPath(reportsDir), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-500)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as FailureMemoryEntry];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

export function recallSimilarFailures(
  entries: FailureMemoryEntry[],
  query: string,
  limit = 3,
): Array<{ task: string; stage: string; lesson: string; score: number }> {
  const q = textEmbedding(query);
  return entries
    .map((e) => ({
      task: e.task,
      stage: e.stage,
      lesson: e.lesson,
      score: Number(cosine(q, e.embedding ?? []).toFixed(4)),
    }))
    .filter((e) => e.score > 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ── 3. Self-healing CI ───────────────────────────────────────────────────

export interface CiDiagnosis {
  category:
    | 'test-failure'
    | 'typecheck'
    | 'lockfile'
    | 'provider-limit'
    | 'timeout'
    | 'secret-scan'
    | 'permission'
    | 'unknown';
  rootCause: string;
  confidence: number;
  safeToQueue: boolean;
  fixTask: {
    title: string;
    problem: string;
    expectedBehavior: string;
    acceptanceCriteria: string[];
    targetFiles: string[];
  } | null;
  excerpt: string;
}

const CI_PATTERNS: Array<{
  category: CiDiagnosis['category'];
  re: RegExp;
  rootCause: string;
  title: string;
  targetFiles: string[];
  safeToQueue: boolean;
}> = [
  {
    category: 'lockfile',
    re: /npm ci.*(lock|sync)|lock file.*not in sync|EUSAGE/i,
    rootCause: 'package-lock.json is out of sync with package.json, so npm ci refuses to install.',
    title: 'Fix npm ci lockfile sync failure',
    targetFiles: ['package.json', 'apps/api/test/advanced.test.ts'],
    safeToQueue: true,
  },
  {
    category: 'typecheck',
    re: /error TS\d+|tsc.*error|typecheck.*fail/i,
    rootCause: 'TypeScript typecheck failed; the log names the file and error code.',
    title: 'Fix TypeScript typecheck failure from CI',
    targetFiles: ['apps/api/src/engine/advanced.ts', 'apps/api/test/advanced.test.ts'],
    safeToQueue: true,
  },
  {
    category: 'test-failure',
    re: /not ok \d+|# fail [1-9]|AssertionError|tests? failed/i,
    rootCause: 'Executed tests failed in CI; fix the code or the wrong test, never delete the assertion to go green.',
    title: 'Fix failing executed tests from CI',
    targetFiles: ['apps/api/test/advanced.test.ts'],
    safeToQueue: true,
  },
  {
    category: 'provider-limit',
    re: /\b429\b|rate limit|quota|no credits|402/i,
    rootCause: 'AI provider limit/credit failure, not a code bug; fallback chain and circuit breaker should skip it.',
    title: 'Harden provider fallback for limit failures',
    targetFiles: ['apps/api/src/ai/gateway.ts', 'apps/api/test/provider-fallback.test.ts'],
    safeToQueue: true,
  },
  {
    category: 'timeout',
    re: /timed out|timeout|ETIMEDOUT|exceeded.*minutes/i,
    rootCause: 'A step exceeded its time budget; look for unbounded retries or a hung provider call.',
    title: 'Bound the CI step that timed out',
    targetFiles: ['apps/api/src/engine/daily-engineering.ts', 'apps/api/test/advanced.test.ts'],
    safeToQueue: true,
  },
  {
    category: 'secret-scan',
    re: /secret scanning|push protection|secret detected/i,
    rootCause: 'GitHub secret scanning blocked a push; rotate the exposed credential first, then remove it from history/code.',
    title: 'Remove detected secret and rotate credential',
    targetFiles: ['SECURITY.md'],
    safeToQueue: false,
  },
  {
    category: 'permission',
    re: /403|Resource not accessible by integration|permission denied/i,
    rootCause: 'Token/integration lacks permission for that resource (workflow files are the usual case); a human must apply or grant.',
    title: 'Resolve CI permission failure',
    targetFiles: ['docs/ADVANCED_FEATURES.md'],
    safeToQueue: false,
  },
];

export function diagnoseCiFailure(logText: string): CiDiagnosis {
  const clean = redactAdvancedText(String(logText ?? '')).slice(-8000);
  for (const pattern of CI_PATTERNS) {
    if (pattern.re.test(clean)) {
      return {
        category: pattern.category,
        rootCause: pattern.rootCause,
        confidence: 0.85,
        safeToQueue: pattern.safeToQueue,
        fixTask: pattern.safeToQueue
          ? {
              title: pattern.title,
              problem: `${pattern.rootCause} CI excerpt: ${clean.slice(-600)}`,
              expectedBehavior:
                'The same CI step passes; guardrails and the full executed test suite decide shipping.',
              acceptanceCriteria: [
                'Root cause named in the daily report with the failing step.',
                'Full npm test and typecheck pass after the fix.',
              ],
              targetFiles: pattern.targetFiles,
            }
          : null,
        excerpt: clean.slice(-600),
      };
    }
  }
  return {
    category: 'unknown',
    rootCause: 'No known CI failure pattern matched; a human or the next daily run must read the full log.',
    confidence: 0.3,
    safeToQueue: false,
    fixTask: null,
    excerpt: clean.slice(-600),
  };
}

// ── 4. Auto test generation (executed paths only) ─────────────────────────

export function executedTestPathFor(modulePath: string): string {
  const rel = modulePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(rel).replace(/\.(ts|tsx|mjs|js)$/, '');
  const slug = base.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  if (rel.startsWith('agents/')) {
    const agent = rel.split('/')[1];
    return `agents/${agent}/test/${slug}.test.mjs`;
  }
  return `apps/api/test/${slug}.test.ts`;
}

export function extractExportedNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(
    /export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    names.add(m[1]);
  }
  return [...names].slice(0, 20);
}

/**
 * Generate a real, executed smoke/contract test for a module's exports.
 * It proves the module loads and its public surface exists; behavioural
 * assertions still come from the task's acceptance criteria.
 */
export function generateTestFile(params: {
  modulePath: string;
  source: string;
}): { relativePath: string; content: string; exports: string[] } {
  const relativePath = executedTestPathFor(params.modulePath);
  const exports = extractExportedNames(params.source);
  const isAgent = relativePath.endsWith('.mjs');
  const importPath = isAgent
    ? `../src/${path.posix.basename(params.modulePath)}`
    : `../src/${params.modulePath.replace(/^apps\/api\/src\//, '').replace(/\.ts$/, '.js')}`;
  const assertions = exports.length
    ? exports
        .map(
          (name) =>
            `  assert.notEqual(mod.${name}, undefined, 'export ${name} must exist');`,
        )
        .join('\n')
    : `  assert.ok(Object.keys(mod).length >= 0);`;
  const content = `import assert from 'node:assert/strict';
import test from 'node:test';
import * as mod from '${importPath}';

// Auto-generated by VYNTHERYX auto test generation (executed path:
// ${relativePath}). Contract test: module loads, public exports exist.
test('${path.posix.basename(params.modulePath)} exports its public surface', () => {
${assertions}
});
`;
  return { relativePath, content, exports };
}

// ── 5. Security scanner ──────────────────────────────────────────────────

export interface SecurityFinding {
  rule: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  path: string;
  line: number;
  message: string;
}

const SECRET_PATTERNS: Array<{ rule: string; re: RegExp; message: string }> = [
  { rule: 'groq-key', re: /\bgsk_[A-Za-z0-9]{20,}\b/, message: 'Possible Groq API key committed.' },
  { rule: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/, message: 'Possible OpenAI API key committed.' },
  { rule: 'github-token', re: /\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}\b/, message: 'Possible GitHub token committed.' },
  { rule: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/, message: 'Possible AWS access key committed.' },
  { rule: 'private-key', re: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/, message: 'Private key material committed.' },
  {
    rule: 'hardcoded-secret',
    re: /(?:api[_-]?key|secret|password)\s*[:=]\s*['"][^'"]{12,}['"]/i,
    message: 'Hardcoded secret-looking assignment; move it to env/secret storage.',
  },
];

const UNSAFE_PATTERNS: Array<{
  rule: string;
  severity: SecurityFinding['severity'];
  re: RegExp;
  message: string;
}> = [
  { rule: 'eval', severity: 'high', re: /\beval\s*\(/, message: 'eval() executes arbitrary code.' },
  {
    rule: 'shell-exec',
    severity: 'high',
    re: /\bexec(?:Sync)?\s*\(\s*[`'"][^`'"]*\$\{/,
    message: 'Shell command built with string interpolation (command injection risk).',
  },
  {
    rule: 'tls-disabled',
    severity: 'medium',
    re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    message: 'TLS certificate verification disabled.',
  },
  {
    rule: 'cors-wildcard',
    severity: 'medium',
    re: /origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*[:=]\s*['"]\*/,
    message: 'Wildcard CORS origin; use an allowlist.',
  },
  {
    rule: 'sql-interpolation',
    severity: 'high',
    re: /(?:query|prepare|exec)\s*\(\s*[`'"][^`'"]*\$\{/,
    message: 'SQL built with string interpolation; use bound parameters.',
  },
];

export function scanSecurity(files: PatchFile[]): {
  findings: SecurityFinding[];
  critical: number;
  ok: boolean;
} {
  const findings: SecurityFinding[] = [];
  for (const file of files.slice(0, 200)) {
    const lines = (file.content ?? '').split('\n');
    lines.forEach((line, idx) => {
      if (/example|placeholder|your[-_ ]|xxxx|REDACTED/i.test(line)) return;
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.re.test(line)) {
          findings.push({
            rule: pattern.rule,
            severity: 'critical',
            path: file.relativePath,
            line: idx + 1,
            message: `${pattern.message} (value not shown; rotate it, then remove.)`,
          });
        }
      }
      for (const pattern of UNSAFE_PATTERNS) {
        if (pattern.re.test(line)) {
          findings.push({
            rule: pattern.rule,
            severity: pattern.severity,
            path: file.relativePath,
            line: idx + 1,
            message: pattern.message,
          });
        }
      }
    });
    // Dependency risk: unpinned or URL/git dependencies in package.json.
    if (path.posix.basename(file.relativePath) === 'package.json') {
      try {
        const pkg = JSON.parse(file.content) as Record<string, Record<string, string>>;
        for (const section of ['dependencies', 'devDependencies']) {
          for (const [name, version] of Object.entries(pkg[section] ?? {})) {
            if (/^(https?:|git\+|file:|\*|latest$)/.test(String(version))) {
              findings.push({
                rule: 'unpinned-dependency',
                severity: 'medium',
                path: file.relativePath,
                line: 1,
                message: `Dependency ${name} uses unpinned/URL version "${version}"; pin a registry version.`,
              });
            }
          }
        }
      } catch {
        findings.push({
          rule: 'invalid-package-json',
          severity: 'low',
          path: file.relativePath,
          line: 1,
          message: 'package.json does not parse as JSON.',
        });
      }
    }
  }
  // Existing guardrails are part of the scanner verdict too.
  for (const violation of checkPatchGuardrails(files).violations) {
    findings.push({
      rule: violation.rule,
      severity: violation.rule === 'secret-logging' ? 'high' : 'medium',
      path: violation.path,
      line: 1,
      message: violation.message,
    });
  }
  const critical = findings.filter((f) => f.severity === 'critical').length;
  return { findings: findings.slice(0, 100), critical, ok: critical === 0 };
}

// ── 6. PR reviewer agent (report only; never posts by itself) ────────────

export interface PrReview {
  verdict: DebateVerdict;
  riskScore: number; // 0 low .. 100 high
  findings: string[];
  commentDraft: string;
  requiresApprovalToPost: true;
}

export function reviewPullRequest(params: {
  title: string;
  files: PatchFile[];
  author?: string;
}): PrReview {
  const findings: string[] = [];
  let risk = 0;
  const files = params.files.slice(0, 100);
  const totalLines = files.reduce((n, f) => n + f.content.split('\n').length, 0);
  if (files.length > 20) {
    risk += 25;
    findings.push(`Large PR: ${files.length} files changed; review in slices.`);
  }
  if (totalLines > 1500) {
    risk += 20;
    findings.push(`Large diff: ~${totalLines} lines of new content.`);
  }
  if (files.some((f) => f.relativePath.startsWith('.github/workflows/'))) {
    risk += 30;
    findings.push('Touches .github/workflows/* — owner must review line by line; never auto-approve workflow runs from forks.');
  }
  const hasCode = files.some((f) => /\.(ts|tsx|mjs|js|py)$/.test(f.relativePath));
  const hasTest = files.some((f) => /test/.test(f.relativePath));
  if (hasCode && !hasTest) {
    risk += 20;
    findings.push('Code changed without an executed test file in the PR.');
  }
  const security = scanSecurity(files);
  for (const finding of security.findings.slice(0, 10)) {
    risk += finding.severity === 'critical' ? 40 : finding.severity === 'high' ? 20 : 8;
    findings.push(`[${finding.severity}] ${finding.path}:${finding.line} ${finding.message}`);
  }
  risk = Math.min(100, risk);
  const verdict: DebateVerdict = risk >= 60 ? 'reject' : risk >= 30 ? 'revise' : 'proceed';
  if (findings.length === 0) findings.push('No deterministic risk findings; still needs green CI + human merge.');
  return {
    verdict,
    riskScore: risk,
    findings,
    commentDraft: [
      `Thanks for the PR${params.author ? `, @${params.author}` : ''}! Automated VYNTHERYX review of "${params.title}": verdict=${verdict}, risk=${risk}/100.`,
      ...findings.map((f) => `- ${f}`),
      'Guardrails + executed tests decide merging; this draft is posted only after operator approval.',
    ].join('\n'),
    requiresApprovalToPost: true,
  };
}

// ── 7. Mission control (goal -> plan -> tasks) ───────────────────────────

export interface MissionTask {
  title: string;
  agent: string;
  category: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  acceptanceCriteria: string[];
  dependsOn: number[];
}
export interface MissionPlan {
  goal: string;
  summary: string;
  tasks: MissionTask[];
  risks: string[];
}

const MISSION_STAGES: Array<{
  match: RegExp;
  tasks: Array<Omit<MissionTask, 'dependsOn'>>;
}> = [
  {
    match: /security|auth|token|secret|vulnerab/i,
    tasks: [
      { title: 'Audit auth and secret handling', agent: 'Security Agent', category: 'security', priority: 'critical', acceptanceCriteria: ['Findings listed with file/line and severity.', 'No secret values in any report.'] },
      { title: 'Fix highest-severity finding with executed test', agent: 'Backend Agent', category: 'security', priority: 'high', acceptanceCriteria: ['Regression test in an executed path fails before, passes after.'] },
    ],
  },
  {
    match: /duplicate|dedupe|dead code/i,
    tasks: [
      { title: 'Inventory duplicate code with file/line evidence', agent: 'Software Architect', category: 'maintenance', priority: 'high', acceptanceCriteria: ['Each duplicate pair listed with file/line and which copy is canonical.', 'No deletion without a test proving the canonical copy is the one executed.'] },
      { title: 'Remove one duplicate safely behind tests', agent: 'Backend Agent', category: 'maintenance', priority: 'high', acceptanceCriteria: ['Exactly one duplicate removed per slice; imports repointed to canonical copy.', 'Full executed suite passes; deletion-ratio guard not triggered.'] },
    ],
  },
  {
    match: /error message|error handling|ux copy/i,
    tasks: [
      { title: 'Inventory user-facing error messages with file/line', agent: 'Frontend Agent', category: 'feature', priority: 'medium', acceptanceCriteria: ['Every error surface listed; blank/generic errors named explicitly.', 'Each message states what happened and the next action; no secret values shown.'] },
      { title: 'Fix worst error messages with executed test', agent: 'Frontend Agent', category: 'feature', priority: 'medium', acceptanceCriteria: ['No blank error rendering; test in executed path covers the fixed message.', 'Web build + visual QA audit pass.'] },
    ],
  },
  {
    match: /logging|correlation|trace|observability/i,
    tasks: [
      { title: 'Add structured logging with correlation IDs to shared modules', agent: 'Backend Agent', category: 'feature', priority: 'high', acceptanceCriteria: ['JSON logs carry one correlationId per run, propagated loader -> CLI -> validation.', '--trace-id flag honoured; UUID auto-generated when omitted.', 'New executed test proves two modules share the same correlationId.'] },
    ],
  },
  {
    match: /test|coverage|quality/i,
    tasks: [
      { title: 'Map untested modules and generate contract tests', agent: 'Testing Agent', category: 'testing', priority: 'high', acceptanceCriteria: ['Generated tests live in executed paths and pass in root npm test.'] },
    ],
  },
  {
    match: /website|ui|dashboard|page|design/i,
    tasks: [
      { title: 'Design mission page state (public read-only vs operator)', agent: 'Software Architect', category: 'feature', priority: 'medium', acceptanceCriteria: ['Visitors see status; every control requires operator token (verified 401).'] },
      { title: 'Build page and verify mobile render', agent: 'Frontend Agent', category: 'feature', priority: 'medium', acceptanceCriteria: ['Web build passes; mobile screenshot checked, no overflow.'] },
    ],
  },
];

export function planMission(goal: string): MissionPlan {
  const cleanGoal = redactAdvancedText(String(goal ?? '')).trim().slice(0, 300);
  const tasks: MissionTask[] = [
    {
      title: `Research and scope: ${cleanGoal || 'mission'}`,
      agent: 'Research Agent',
      category: 'research',
      priority: 'high',
      acceptanceCriteria: ['Problem, evidence and smallest useful slice written down.', 'Out-of-scope items named explicitly.'],
      dependsOn: [],
    },
  ];
  for (const stage of MISSION_STAGES) {
    if (stage.match.test(cleanGoal)) {
      for (const task of stage.tasks) {
        tasks.push({ ...task, dependsOn: [tasks.length - 1] });
      }
    }
  }
  tasks.push(
    {
      title: 'Implement smallest verified slice',
      agent: 'Backend Agent',
      category: 'feature',
      priority: 'high',
      acceptanceCriteria: ['Guardrails pass; typecheck and full executed tests pass.', 'Debate + judge verdicts recorded in the report.'],
      dependsOn: [tasks.length - 1],
    },
    {
      title: 'Document honestly and draft release notes',
      agent: 'Documentation Agent',
      category: 'documentation',
      priority: 'medium',
      acceptanceCriteria: ['README/docs state what works and v1 limits; no unverified claims.'],
      dependsOn: [tasks.length - 1],
    },
  );
  return {
    goal: cleanGoal,
    summary: `Mission plan: ${tasks.length} tasks, research first, verified slice before docs. Operator approval is required before any task runs or posts.`,
    tasks: tasks.slice(0, 10),
    risks: [
      'Free-tier provider limits can defer AI steps; deterministic checks still run.',
      'Nothing ships on debate/judge opinion alone — executed tests decide.',
    ],
  };
}

// ── 8. Multi-repo manager ────────────────────────────────────────────────

export interface RepoHealthInput {
  fullName: string;
  pushedAt?: string | null;
  openIssues?: number;
  openPrs?: number;
  stars?: number;
  forks?: number;
  archived?: boolean;
  hasLicense?: boolean;
  hasReadme?: boolean;
}
export interface RepoHealth {
  fullName: string;
  score: number; // 0..100
  grade: 'healthy' | 'watch' | 'stale' | 'archived';
  actions: string[];
}

export function scoreRepoHealth(repo: RepoHealthInput, now = Date.now()): RepoHealth {
  if (repo.archived) {
    return { fullName: repo.fullName, score: 0, grade: 'archived', actions: ['Archived: no action.'] };
  }
  let score = 100;
  const actions: string[] = [];
  const ageDays = repo.pushedAt
    ? (now - new Date(repo.pushedAt).getTime()) / 86_400_000
    : 999;
  if (ageDays > 180) {
    score -= 35;
    actions.push(`No push in ${Math.floor(ageDays)} days: archive, revive, or mark old version.`);
  } else if (ageDays > 60) {
    score -= 15;
    actions.push('Quiet for 60+ days: check if still a principal project.');
  }
  if ((repo.openIssues ?? 0) > 10) {
    score -= 15;
    actions.push(`${repo.openIssues} open issues: triage duplicates/stale first.`);
  }
  if ((repo.openPrs ?? 0) > 3) {
    score -= 10;
    actions.push(`${repo.openPrs} open PRs awaiting review.`);
  }
  if (repo.hasLicense === false) {
    score -= 15;
    actions.push('No LICENSE: add MIT before promoting.');
  }
  if (repo.hasReadme === false) {
    score -= 15;
    actions.push('No README: claims/install/usage missing.');
  }
  score = Math.max(0, Math.min(100, score));
  return {
    fullName: repo.fullName,
    score,
    grade: score >= 80 ? 'healthy' : score >= 55 ? 'watch' : 'stale',
    actions: actions.length ? actions : ['Healthy: no action needed.'],
  };
}

export function multiRepoReport(repos: RepoHealthInput[], now = Date.now()) {
  const scored = repos.slice(0, 200).map((r) => scoreRepoHealth(r, now));
  const active = scored.filter((r) => r.grade !== 'archived');
  return {
    total: scored.length,
    archived: scored.length - active.length,
    averageScore: active.length
      ? Math.round(active.reduce((n, r) => n + r.score, 0) / active.length)
      : 0,
    needsAttention: scored
      .filter((r) => r.grade === 'watch' || r.grade === 'stale')
      .sort((a, b) => a.score - b.score)
      .slice(0, 20),
    repos: scored,
  };
}

// ── 9. Smart provider router ─────────────────────────────────────────────

export type TaskComplexity = 'low' | 'medium' | 'high';
export interface RouterDecision {
  complexity: TaskComplexity;
  preferredOrder: string[];
  maxTokens: number;
  reason: string;
}

/**
 * Route by task complexity inside the existing free-first fallback:
 * small tasks stay on the fastest free providers with a tight token cap;
 * hard tasks may use stronger fallbacks. Explicit providerId and the
 * circuit breaker in the gateway always win over this ordering.
 */
export function routeProvider(params: {
  title?: string;
  category?: string;
  promptChars?: number;
  targetFiles?: number;
  complexity?: TaskComplexity;
  availableProviderIds: string[];
}): RouterDecision {
  const text = `${params.title ?? ''} ${params.category ?? ''}`.toLowerCase();
  let complexity: TaskComplexity = params.complexity ?? 'medium';
  if (params.complexity) {
    // caller override wins
  } else if (
    /security|architecture|migration|refactor|debug|race|concurren/.test(text) ||
    (params.promptChars ?? 0) > 12000 ||
    (params.targetFiles ?? 0) > 3
  ) {
    complexity = 'high';
  } else if (
    /docs|readme|typo|rename|comment|changelog/.test(text) &&
    (params.promptChars ?? 0) < 4000
  ) {
    complexity = 'low';
  }
  const freeFirst = [
    'env_groq',
    'env_gemini',
    'env_openrouter',
    'env_cerebras',
    'env_mistral',
    'env_together',
    'env_sambanova',
    'env_huggingface',
    'env_meta',
    'env_openai',
    'env_anthropic',
  ];
  const strongFirst = [
    'env_groq',
    'env_gemini',
    'env_meta',
    'env_openai',
    'env_anthropic',
    'env_openrouter',
    'env_cerebras',
    'env_mistral',
    'env_together',
    'env_sambanova',
    'env_huggingface',
  ];
  const order = complexity === 'high' ? strongFirst : freeFirst;
  const available = new Set(params.availableProviderIds);
  const preferredOrder = [
    ...order.filter((id) => available.has(id)),
    ...params.availableProviderIds.filter((id) => !order.includes(id)),
  ];
  return {
    complexity,
    preferredOrder,
    maxTokens: complexity === 'low' ? 2048 : complexity === 'medium' ? 4096 : 6144,
    reason:
      complexity === 'low'
        ? 'Small task: fastest free providers, tight token cap saves quota.'
        : complexity === 'high'
          ? 'Hard task: strong providers allowed after Groq/Gemini; fallback + circuit breaker still apply.'
          : 'Normal task: free-first chain as before.',
  };
}

// ── 10. Release manager ──────────────────────────────────────────────────

export interface ReleaseDraft {
  version: string;
  title: string;
  notes: string;
  changelogEntry: string;
  requiresApprovalToPublish: true;
}

export function bumpVersion(
  current: string,
  commits: string[],
): { version: string; bump: 'major' | 'minor' | 'patch' } {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(current.trim());
  const [major, minor, patch] = match
    ? [Number(match[1]), Number(match[2]), Number(match[3])]
    : [0, 1, 0];
  const text = commits.join('\n');
  if (/BREAKING|!:/.test(text)) return { version: `v${major + 1}.0.0`, bump: 'major' };
  if (/^feat(\(|:)/m.test(text)) return { version: `v${major}.${minor + 1}.0`, bump: 'minor' };
  return { version: `v${major}.${minor}.${patch + 1}`, bump: 'patch' };
}

export function draftRelease(params: {
  currentVersion: string;
  commits: string[];
  dateIst?: string;
}): ReleaseDraft {
  const commits = params.commits.slice(0, 100).map((c) => redactAdvancedText(c).slice(0, 200));
  const { version, bump } = bumpVersion(params.currentVersion, commits);
  const groups: Record<string, string[]> = {
    Features: [],
    Fixes: [],
    Security: [],
    Docs: [],
    Other: [],
  };
  for (const commit of commits) {
    if (/^feat/.test(commit)) groups.Features.push(commit);
    else if (/^fix/.test(commit)) groups.Fixes.push(commit);
    else if (/^security/.test(commit)) groups.Security.push(commit);
    else if (/^docs/.test(commit)) groups.Docs.push(commit);
    else groups.Other.push(commit);
  }
  const sections = Object.entries(groups)
    .filter(([, items]) => items.length > 0)
    .map(([name, items]) => `### ${name}\n${items.map((i) => `- ${i}`).join('\n')}`);
  const date = params.dateIst ?? new Date().toISOString().slice(0, 10);
  const notes = [
    `## VYNTHERYX ${version} (${date})`,
    '',
    `Semver ${bump} bump from ${params.currentVersion}, drafted from ${commits.length} commit(s).`,
    '',
    ...(sections.length ? sections : ['- No commits supplied; draft only.']),
    '',
    'Draft only — publishing a GitHub release needs operator approval.',
  ].join('\n');
  return {
    version,
    title: `VYNTHERYX ${version}`,
    notes,
    changelogEntry: notes,
    requiresApprovalToPublish: true,
  };
}
