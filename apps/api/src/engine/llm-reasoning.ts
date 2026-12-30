import { z } from 'zod';
import type { CoreAgentGateway } from './core-agents.js';

/**
 * LLM reasoning for ALL 25 agents, quota-safe by rotation.
 *
 * Honesty contract: the deterministic sweep result is ground truth fed
 * INTO the prompt; the LLM adds judgement on top and can never invent a
 * verdict when no provider answered — verdict is null then, and the
 * deterministic result stands alone. Calls are sequential and capped
 * per sweep (Groq free tier ~8k tokens/min), so each sweep reasons
 * about a rotating cohort (weakest agents first) and every agent gets
 * LLM judgement over successive sweeps instead of only 3 agents ever.
 * Guardrails after the call: an idle/empty-scan agent can never get a
 * "proceed", and a failed deterministic run can never be talked into
 * one either.
 */
export const LLM_COHORT_ORDER = [
  'java-engineer', 'c-engineer', 'cpp-engineer',
  'generative-ai-engineer', 'product-strategist', 'devops-agent',
  'github-agent', 'release-management-agent', 'javascript-engineer',
  'quality-monitoring-agent', 'idea-intelligence-agent',
  'deployment-agent', 'documentation-agent', 'frontend-agent',
  'python-engineer', 'dependency-management-agent',
  'database-engineer', 'debugging-agent', 'performance-agent',
  'ai-ml-engineer', 'research-agent', 'software-architect',
  'backend-agent', 'testing-agent', 'security-agent',
] as const;
export type LlmReasoningSlug = (typeof LLM_COHORT_ORDER)[number];
/** Back-compat name: now all 25, in cohort (weakest-first) order. */
export const LLM_REASONING_SLUGS = LLM_COHORT_ORDER;

const MISSIONS: Record<LlmReasoningSlug, string> = {
  'java-engineer': 'Judge Java findings: correctness, exception handling, SQL safety, concurrency. If no Java code was audited, say evidence is insufficient — never rate unseen code.',
  'c-engineer': 'Judge C findings: memory safety, buffer bounds, ownership/leaks, unchecked returns. If no C code was audited, say evidence is insufficient.',
  'cpp-engineer': 'Judge C++ findings: RAII/ownership, raw pointers, header hygiene, undefined behaviour. Ground claims in the audited source only.',
  'generative-ai-engineer': 'Judge prompt/schema quality for LLM features: injection resistance, schema strictness, token budget, failure modes. Ground every claim in the deterministic findings provided.',
  'product-strategist': 'Judge whether this work is worth doing: user impact, evidence strength, opportunity cost. Challenge the formula score with the evidence provided; say when evidence is too thin to decide.',
  'devops-agent': 'Judge CI/workflow findings across ALL workflows: duplicate crons, permissions, concurrency, pinning, timeouts. Name the single highest-risk workflow issue first.',
  'github-agent': 'Judge repo hygiene: commit quality, branch naming, dirty tree. Say what a maintainer should clean before the next push.',
  'release-management-agent': 'Judge release readiness from real commits: semver correctness, breaking changes, changelog honesty. Never invent a version bump the commits do not support.',
  'javascript-engineer': 'Judge JavaScript findings across the scanned files: syntax failures first, then eval/unhandled-promise/TODO debt. Prioritise by severity, not count.',
  'quality-monitoring-agent': 'Judge code-quality metrics: test ratio, TODO density, large files, duplication. Say which metric is lying or missing, if any.',
  'idea-intelligence-agent': 'Judge novelty/duplication of the candidate against existing titles. A high similarity score means reject or merge — do not talk it into novelty.',
  'deployment-agent': 'Judge deployment readiness: Dockerfile pinning, non-root, secrets in ENV, health checks. Name the blocker that would fail a real deploy.',
  'documentation-agent': 'Judge documentation honesty: do the docs match the code and commands that exist? Flag claims the deterministic audit could not verify.',
  'frontend-agent': 'Judge frontend findings: accessibility (labels/aria/headings), semantics, mobile behaviour. Prioritise user-facing breakage over style.',
  'python-engineer': 'Judge Python findings across scanned files: unsafe eval/pickle/shell, swallowed exceptions, compile failures. Compile failures outrank style findings.',
  'dependency-management-agent': 'Judge dependency risk across workspace packages: pinning, version mismatches, licences. Never recommend an upgrade you cannot see a version for.',
  'database-engineer': 'Judge schema findings: primary keys, FK indexes, integrity. Name the query pattern that would hurt first as data grows.',
  'debugging-agent': 'Judge diagnosed failure traces: is the likely-cause class credible for the top frame? Say what evidence would confirm or refute it. Frameless traces stay undiagnosed.',
  'performance-agent': 'Judge measured latency sources separately (never pooled): sample size, outliers, budget. Refuse a verdict on thin samples.',
  'ai-ml-engineer': 'Judge ML metric evidence: distribution, drift, leakage, sample size. An untrained predictor must stay labelled untrained.',
  'research-agent': 'Synthesise the corpus evidence: what is actually supported, what is missing, what to verify next. Never cite sources not present in the provided text.',
  'software-architect': 'Judge architecture findings: cycles, fan-in/out, god files. Name the boundary that should be split first and why.',
  'backend-agent': 'Judge API findings: duplicate routes, mutating routes without auth hints, health route. Auth gaps outrank style.',
  'testing-agent': 'Judge test evidence: real executed counts, tautology/focused/skipped tests. A green count with tautologies is not proof.',
  'security-agent': 'Judge security findings by exploitability: secrets, eval, innerHTML, SQL concat, weak crypto, CORS/TLS. Never downgrade a high-severity finding without naming why.',
};

export const llmVerdictSchema = z.object({
  summary: z.string().min(1).max(600),
  verdict: z.enum(['proceed', 'revise', 'reject', 'insufficient-evidence']),
  confidence: z.number().min(0).max(1),
  risks: z.array(z.string().max(300)).max(6).default([]),
  nextSteps: z.array(z.string().max(300)).max(6).default([]),
});
export type LlmVerdict = z.infer<typeof llmVerdictSchema>;

export type EvidenceQuality = 'real' | 'idle' | 'failed';

export interface LlmReasoningResult {
  slug: LlmReasoningSlug;
  verdict: LlmVerdict | null; // null = no provider answer; never invented
  tokensIn: number;
  tokensOut: number;
  error: string | null;
}

export function llmReasoningEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VYNTHERYX_LLM_AGENTS !== '0';
}

/** Bounded LLM-reasoning calls per sweep (free-tier quota guard). */
export function llmReasoningMaxCalls(env: NodeJS.ProcessEnv = process.env): number {
  // Local Ollama has no per-minute quota and costs nothing, so an operator
  // who explicitly declares a local provider may reason about ALL 25 agents
  // every sweep. Cloud/free-tier stays bounded at 8 — config alone cannot
  // remove the quota guard for a metered provider.
  const local = env.VYNTHERYX_LLM_LOCAL_OLLAMA === '1';
  const cap = local ? LLM_COHORT_ORDER.length : 8;
  const raw = Number(env.VYNTHERYX_LLM_AGENT_MAX_CALLS);
  if (!Number.isFinite(raw)) return local ? LLM_COHORT_ORDER.length : 3;
  return Math.max(0, Math.min(cap, Math.floor(raw)));
}

/**
 * Rotating cohort: 6-hour buckets walk the weakest-first order, so with
 * the default cap of 3 every one of the 25 agents gets LLM judgement
 * within 9 sweeps (~54h of always-on sweeps, 9 daily sweeps) instead
 * of the same 3 forever. Pure/deterministic for a given timestamp.
 */
export function selectLlmCohort(
  nowMs: number,
  maxCalls = llmReasoningMaxCalls(),
  prioritySlugs: readonly string[] = [],
): LlmReasoningSlug[] {
  const cap = Math.max(0, Math.min(LLM_COHORT_ORDER.length, Math.floor(maxCalls)));
  if (cap === 0) return [];
  // Sweep-history consumer: agents that regressed in recorded sweep
  // history get LLM judgement first next sweep (mechanical response to
  // measured regression, not a guess). Unknown slugs are ignored, the
  // quota cap is still honoured, rotation fills the remaining slots.
  const cohort: LlmReasoningSlug[] = [];
  for (const slug of prioritySlugs) {
    if (cohort.length >= cap) break;
    if ((LLM_COHORT_ORDER as readonly string[]).includes(slug)
      && !cohort.includes(slug as LlmReasoningSlug)) {
      cohort.push(slug as LlmReasoningSlug);
    }
  }
  const cohorts = Math.ceil(LLM_COHORT_ORDER.length / cap);
  const bucket = Math.floor(nowMs / (6 * 60 * 60 * 1000));
  const start = (((bucket % cohorts) + cohorts) % cohorts) * cap;
  for (let i = 0; cohort.length < cap && i < LLM_COHORT_ORDER.length; i++) {
    const slug = LLM_COHORT_ORDER[(start + i) % LLM_COHORT_ORDER.length];
    if (!cohort.includes(slug)) cohort.push(slug);
  }
  return cohort;
}

/**
 * Mechanical guardrails on the LLM's own verdict: idle evidence can
 * only ever be insufficient-evidence, and a failed deterministic run
 * can never be talked into "proceed".
 */
export function applyVerdictGuardrails(
  result: LlmReasoningResult,
  evidence: EvidenceQuality,
): LlmReasoningResult {
  if (!result.verdict) return result;
  const v = { ...result.verdict, risks: [...result.verdict.risks] };
  if (evidence === 'idle' && v.verdict !== 'insufficient-evidence') {
    v.verdict = 'insufficient-evidence';
    v.confidence = Math.min(v.confidence, 0.3);
    v.risks.push('Guardrail: agent audited no real input (idle/empty scan); LLM verdict downgraded to insufficient-evidence.');
  } else if (evidence === 'failed' && v.verdict === 'proceed') {
    v.verdict = 'revise';
    v.confidence = Math.min(v.confidence, 0.5);
    v.risks.push('Guardrail: deterministic run failed; LLM "proceed" downgraded to revise.');
  }
  return { ...result, verdict: v };
}

export async function runLlmReasoning(
  gateway: CoreAgentGateway,
  slug: LlmReasoningSlug,
  deterministicSummary: string,
  context: string,
  timeoutMs = 45_000,
): Promise<LlmReasoningResult> {
  try {
    const res = await gateway.generateJson<unknown>({
      temperature: 0.2,
      maxTokens: 1024,
      timeoutMs,
      systemInstruction:
        `You are the VYNTHERYX ${slug}. Mission: ${MISSIONS[slug]} ` +
        'Deterministic findings below are ground truth; do not contradict them without naming why. ' +
        'If evidence is too thin, verdict must be insufficient-evidence. Reply compact JSON only.',
      messages: [{
        role: 'user',
        content:
          `Context: ${context.slice(0, 1500)}\n\n` +
          `Deterministic sweep result (ground truth):\n${deterministicSummary.slice(0, 2500)}`,
      }],
      jsonSchema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          verdict: { type: 'string', enum: ['proceed', 'revise', 'reject', 'insufficient-evidence'] },
          confidence: { type: 'number' },
          risks: { type: 'array', items: { type: 'string' } },
          nextSteps: { type: 'array', items: { type: 'string' } },
        },
        required: ['summary', 'verdict', 'confidence'],
      },
    });
    return {
      slug,
      verdict: llmVerdictSchema.parse(res.data),
      tokensIn: res.raw.tokensIn,
      tokensOut: res.raw.tokensOut,
      error: null,
    };
  } catch (err) {
    return {
      slug, verdict: null, tokensIn: 0, tokensOut: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Sequential by design (free-tier tokens/min); cap honoured. */
export async function runLlmReasoningSweep(
  gateway: CoreAgentGateway,
  items: Array<{
    slug: LlmReasoningSlug;
    deterministicSummary: string;
    context: string;
    evidence?: EvidenceQuality;
  }>,
  maxCalls = llmReasoningMaxCalls(),
): Promise<LlmReasoningResult[]> {
  const results: LlmReasoningResult[] = [];
  for (const item of items.slice(0, Math.max(0, maxCalls))) {
    const raw = await runLlmReasoning(
      gateway, item.slug, item.deterministicSummary, item.context,
    );
    results.push(applyVerdictGuardrails(raw, item.evidence ?? 'real'));
  }
  return results;
}

export function formatLlmVerdict(result: LlmReasoningResult): string {
  if (!result.verdict) {
    return `LLM reasoning: no provider answer (${result.error ?? 'unavailable'}) — deterministic result stands, no invented score.`;
  }
  const v = result.verdict;
  return `LLM reasoning: verdict=${v.verdict} confidence=${v.confidence.toFixed(2)} — ${v.summary}` +
    (v.nextSteps.length ? ` Next: ${v.nextSteps.join('; ')}` : '');
}
