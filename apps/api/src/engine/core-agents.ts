import { z } from 'zod';
import {
  checkPatchGuardrails,
  type PatchFile,
} from './patch-guardrails.js';
import { formatSharedMemoryForPrompt, type SharedMemory } from './shared-memory.js';

/**
 * Core agent framework: the five agents that get a real LLM brain first
 * (Research, Architect, Backend, Testing, Security), on one shared runner.
 *
 * Honest scope: this is the framework + structured-output contract +
 * deterministic tool pre-checks (guardrails for Security/Testing). Agents
 * propose; the daily engine's guardrails + test gate still decide what
 * ships. Token-budget aware for Groq free tier: capped maxTokens and
 * sequential execution (429 backoff lives in the provider adapter).
 */

export const CORE_AGENT_SLUGS = [
  'research-agent',
  'software-architect',
  'backend-agent',
  'testing-agent',
  'security-agent',
] as const;
export type CoreAgentSlug = (typeof CORE_AGENT_SLUGS)[number];

export interface CoreAgentDefinition {
  slug: CoreAgentSlug;
  role: string;
  mission: string;
  tools: string[];
  maxTokens: number;
}

export const CORE_AGENTS: Record<CoreAgentSlug, CoreAgentDefinition> = {
  'research-agent': {
    slug: 'research-agent',
    role: 'Research Agent',
    mission:
      'Gather evidence from permitted sources, classify claims honestly, and propose only problems with traceable sources.',
    tools: ['fetch_url_ssrf_guarded', 'keyword_extract', 'shared_memory_read'],
    maxTokens: 1536,
  },
  'software-architect': {
    slug: 'software-architect',
    role: 'Software Architect',
    mission:
      'Design the smallest architecture that solves the task, name trade-offs, and reject scope creep.',
    tools: ['dependency_graph', 'shared_memory_read', 'patch_guardrails'],
    maxTokens: 1536,
  },
  'backend-agent': {
    slug: 'backend-agent',
    role: 'Backend Developer',
    mission:
      'Implement API/backend changes with validation, auth and a /health contract; never log secrets.',
    tools: ['http_contract_check', 'patch_guardrails', 'test_runner'],
    maxTokens: 2048,
  },
  'testing-agent': {
    slug: 'testing-agent',
    role: 'Testing Engineer',
    mission:
      'Write tests that actually execute in the repo test command and prove the change; flag unexecuted test files.',
    tools: ['test_runner', 'patch_guardrails', 'shared_memory_read'],
    maxTokens: 1536,
  },
  'security-agent': {
    slug: 'security-agent',
    role: 'Security Engineer',
    mission:
      'Find credential leaks, arbitrary file reads, unbounded caches and missing validation before anything ships.',
    tools: ['secret_scan', 'patch_guardrails', 'shared_memory_read'],
    maxTokens: 1536,
  },
};

export const coreAgentOutputSchema = z.object({
  summary: z.string().min(1).max(600),
  verdict: z.enum(['proceed', 'revise', 'reject']),
  risks: z.array(z.string().max(300)).max(8).default([]),
  nextSteps: z.array(z.string().max(300)).max(8).default([]),
});
export type CoreAgentOutput = z.infer<typeof coreAgentOutputSchema>;

export interface CoreAgentGateway {
  generateJson<T>(options: {
    temperature?: number;
    maxTokens?: number;
    systemInstruction?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    jsonSchema: Record<string, unknown>;
  }): Promise<{
    data: T;
    raw: { tokensIn: number; tokensOut: number };
  }>;
}

export interface CoreAgentRunResult {
  slug: CoreAgentSlug;
  output: CoreAgentOutput;
  deterministicFindings: string[];
  tokensIn: number;
  tokensOut: number;
}

/**
 * Deterministic tool pre-checks that run before/without the LLM, so
 * Security and Testing verdicts are grounded in code, not vibes.
 */
export function runDeterministicTools(
  slug: CoreAgentSlug,
  patchFiles: PatchFile[] = [],
): string[] {
  const findings: string[] = [];
  if (slug === 'security-agent' || slug === 'testing-agent' || slug === 'backend-agent') {
    const guard = checkPatchGuardrails(patchFiles);
    for (const v of guard.violations) {
      findings.push(`[${v.rule}] ${v.path}: ${v.message}`);
    }
    if (guard.ok && patchFiles.length > 0) {
      findings.push('patch guardrails: no violations');
    }
  }
  return findings;
}

export async function runCoreAgent(
  gateway: CoreAgentGateway,
  slug: CoreAgentSlug,
  task: string,
  opts: { memory?: SharedMemory; patchFiles?: PatchFile[] } = {},
): Promise<CoreAgentRunResult> {
  const def = CORE_AGENTS[slug];
  const deterministicFindings = runDeterministicTools(slug, opts.patchFiles);
  const memoryBlock = opts.memory
    ? `\n${formatSharedMemoryForPrompt(opts.memory)}`
    : '';
  const findingsBlock =
    deterministicFindings.length > 0
      ? `\nDeterministic tool findings (treat as ground truth):\n${deterministicFindings.map((f) => `- ${f}`).join('\n')}`
      : '';
  const res = await gateway.generateJson<unknown>({
    temperature: 0.2,
    maxTokens: Math.min(def.maxTokens, 2048),
    systemInstruction: `You are the VYNTHERYX ${def.role}. Mission: ${def.mission} Tools available: ${def.tools.join(', ')}. Reply with compact JSON only.`,
    messages: [
      {
        role: 'user',
        content: `Task: ${task}${memoryBlock}${findingsBlock}`,
      },
    ],
    jsonSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        verdict: { type: 'string', enum: ['proceed', 'revise', 'reject'] },
        risks: { type: 'array', items: { type: 'string' } },
        nextSteps: { type: 'array', items: { type: 'string' } },
      },
      required: ['summary', 'verdict'],
    },
  });
  const output = coreAgentOutputSchema.parse(res.data);
  // A guardrail violation can never be talked into "proceed".
  if (
    deterministicFindings.some((f) => f.startsWith('[')) &&
    output.verdict === 'proceed'
  ) {
    output.verdict = 'revise';
    output.risks = [...output.risks, 'Deterministic guardrail violations must be fixed first.'];
  }
  return {
    slug,
    output,
    deterministicFindings,
    tokensIn: res.raw.tokensIn,
    tokensOut: res.raw.tokensOut,
  };
}

/** Sequential by design: Groq free tier is ~8k tokens/minute. */
export async function runCoreAgentsSequentially(
  gateway: CoreAgentGateway,
  slugs: CoreAgentSlug[],
  task: string,
  opts: { memory?: SharedMemory; patchFiles?: PatchFile[] } = {},
): Promise<CoreAgentRunResult[]> {
  const results: CoreAgentRunResult[] = [];
  for (const slug of slugs) {
    results.push(await runCoreAgent(gateway, slug, task, opts));
  }
  return results;
}
