import { z } from 'zod';
import type { CoreAgentGateway } from './core-agents.js';

/**
 * LLM reasoning for the three formula-capped agents:
 * generative-ai-engineer, product-strategist, research-agent.
 *
 * Honesty contract (same as core agents): the deterministic sweep result
 * is ground truth fed INTO the prompt; the LLM adds judgement on top and
 * can never invent a score when no provider answered — llmVerdict is
 * null then, and the deterministic result stands alone. Calls are
 * sequential and capped (Groq free tier ~8k tokens/min), non-blocking:
 * any failure returns null for that agent, never aborts the sweep.
 */
export const LLM_REASONING_SLUGS = [
  'generative-ai-engineer',
  'product-strategist',
  'research-agent',
] as const;
export type LlmReasoningSlug = (typeof LLM_REASONING_SLUGS)[number];

const MISSIONS: Record<LlmReasoningSlug, string> = {
  'generative-ai-engineer':
    'Judge prompt/schema quality for LLM features: injection resistance, schema strictness, token budget, failure modes. Ground every claim in the deterministic findings provided.',
  'product-strategist':
    'Judge whether this work is worth doing: user impact, evidence strength, opportunity cost. Challenge the formula score with the evidence provided; say when evidence is too thin to decide.',
  'research-agent':
    'Synthesise the corpus evidence: what is actually supported, what is missing, what to verify next. Never cite sources not present in the provided text.',
};

export const llmVerdictSchema = z.object({
  summary: z.string().min(1).max(600),
  verdict: z.enum(['proceed', 'revise', 'reject', 'insufficient-evidence']),
  confidence: z.number().min(0).max(1),
  risks: z.array(z.string().max(300)).max(6).default([]),
  nextSteps: z.array(z.string().max(300)).max(6).default([]),
});
export type LlmVerdict = z.infer<typeof llmVerdictSchema>;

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
  const raw = Number(env.VYNTHERYX_LLM_AGENT_MAX_CALLS);
  if (!Number.isFinite(raw)) return 3;
  return Math.max(0, Math.min(3, Math.floor(raw)));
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
  items: Array<{ slug: LlmReasoningSlug; deterministicSummary: string; context: string }>,
  maxCalls = llmReasoningMaxCalls(),
): Promise<LlmReasoningResult[]> {
  const results: LlmReasoningResult[] = [];
  for (const item of items.slice(0, Math.max(0, maxCalls))) {
    results.push(await runLlmReasoning(
      gateway, item.slug, item.deterministicSummary, item.context,
    ));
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
