import { z } from 'zod';
import {
  checkPatchGuardrails,
  type PatchFile,
} from './patch-guardrails.js';
import { formatSharedMemoryForPrompt, type SharedMemory } from './shared-memory.js';
import {
  fenceUntrustedContent,
  UNTRUSTED_CONTENT_RULE,
} from '../security/prompt-fencing.js';

/**
 * Core agent framework: the five agents that get a real LLM brain first
 * (Research, Architect, Backend, Testing, Security), on one shared runner.
 *
 * Live-wired into the daily engine (2026-12-26): one core agent reviews
 * each queued task before patch generation and its guidance is fed into
 * the patch prompt. Agents propose; the daily engine's guardrails +
 * Glimmer judge + test gate still decide what ships. Token-budget aware
 * for free tiers: capped maxTokens, bounded calls per run, per-call
 * timeout, and any core-agent failure is non-blocking.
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
    timeoutMs?: number;
    systemInstruction?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    jsonSchema: Record<string, unknown>;
  }): Promise<{
    data: T;
    raw: { tokensIn: number; tokensOut: number };
  }>;
}

/** Live wiring switch: on by default, opt out with VYNTHERYX_CORE_AGENTS=0. */
export function coreAgentsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.VYNTHERYX_CORE_AGENTS !== '0' && env.VYNTRIX_CORE_AGENTS !== '0';
}

/** Bounded core-agent calls per daily run (free-tier quota guard). */
export function coreAgentMaxCalls(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = Number(env.VYNTHERYX_CORE_AGENT_MAX_CALLS);
  if (!Number.isFinite(raw)) return 5;
  return Math.max(0, Math.min(10, Math.floor(raw)));
}

/**
 * Pick the one core agent that reviews a daily task before patch
 * generation. Assigned-agent name wins; otherwise category decides, so
 * all five core agents get live work over a normal queue.
 */
export function selectCoreAgentSlug(task: {
  category?: string;
  assignedAgent?: string;
  title?: string;
}): CoreAgentSlug {
  const assigned = (task.assignedAgent ?? '').toLowerCase();
  if (assigned.includes('security')) return 'security-agent';
  if (assigned.includes('test')) return 'testing-agent';
  if (assigned.includes('architect')) return 'software-architect';
  if (assigned.includes('research')) return 'research-agent';
  if (assigned.includes('backend')) return 'backend-agent';
  switch ((task.category ?? '').toLowerCase()) {
    case 'security':
      return 'security-agent';
    case 'testing':
      return 'testing-agent';
    case 'documentation':
      return 'research-agent';
    case 'enhancement':
    case 'agent-improvement':
    case 'automation':
      return 'software-architect';
    default:
      return 'backend-agent';
  }
}

/** Compact guidance block fed into the patch-generation prompt. */
export function formatCoreAgentGuidance(result: CoreAgentRunResult): string {
  const def = CORE_AGENTS[result.slug];
  const lines = [
    `Core agent review (${def.role}, verdict=${result.output.verdict}): ${result.output.summary}`,
  ];
  if (result.output.risks.length > 0) {
    lines.push(`Risks to avoid: ${result.output.risks.join('; ')}`);
  }
  if (result.output.nextSteps.length > 0) {
    lines.push(`Next steps: ${result.output.nextSteps.join('; ')}`);
  }
  if (result.deterministicFindings.length > 0) {
    lines.push(
      `Deterministic findings: ${result.deterministicFindings.join('; ')}`,
    );
  }
  lines.push(
    'Follow this guidance unless it conflicts with the test path contract, guardrails, or existing tests.',
  );
  return lines.join('\n');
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
  opts: { memory?: SharedMemory; patchFiles?: PatchFile[]; timeoutMs?: number } = {},
): Promise<CoreAgentRunResult> {
  const def = CORE_AGENTS[slug];
  const deterministicFindings = runDeterministicTools(slug, opts.patchFiles);
  const memoryBlock = opts.memory
    ? `\n${fenceUntrustedContent('core-agent-shared-memory', formatSharedMemoryForPrompt(opts.memory))}`
    : '';
  const findingsBlock =
    deterministicFindings.length > 0
      ? `\nDeterministic tool findings (treat as ground truth):\n${deterministicFindings.map((f) => `- ${f}`).join('\n')}`
      : '';
  const res = await gateway.generateJson<unknown>({
    temperature: 0.2,
    maxTokens: Math.min(def.maxTokens, 2048),
    timeoutMs: opts.timeoutMs,
    systemInstruction: `You are the VYNTHERYX ${def.role}. Mission: ${def.mission} Tools available: ${def.tools.join(', ')}. Reply with compact JSON only. ${UNTRUSTED_CONTENT_RULE}`,
    messages: [
      {
        role: 'user',
        content: `${fenceUntrustedContent('core-agent-task', `Task: ${task}`)}${memoryBlock}${findingsBlock}`,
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

/**
 * Non-blocking wrapper for the daily loop: a core-agent timeout, provider
 * failure, or malformed reply returns null and the task proceeds without
 * guidance instead of failing the run.
 */
export async function runCoreAgentSafely(
  gateway: CoreAgentGateway,
  slug: CoreAgentSlug,
  task: string,
  opts: { memory?: SharedMemory; patchFiles?: PatchFile[]; timeoutMs?: number } = {},
): Promise<CoreAgentRunResult | null> {
  const timeoutMs = opts.timeoutMs ?? 45_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runCoreAgent(gateway, slug, task, { ...opts, timeoutMs }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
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
