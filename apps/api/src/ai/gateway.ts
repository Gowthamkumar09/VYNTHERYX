import type { ProviderDTO, ProviderType } from '@vyntheryx/shared';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import {
  advancedFeatureEnabled,
  routeProvider,
} from '../engine/advanced.js';
import { AnthropicAdapter } from './adapters/anthropic.js';
import { GeminiAdapter, RECOMMENDED_GEMINI_MODELS } from './adapters/gemini.js';
import { OllamaAdapter } from './adapters/ollama.js';
import { OpenAICompatibleAdapter } from './adapters/openai.js';
import {
  type GenerateOptions,
  type GenerateResult,
  type ProviderAdapter,
  ProviderNotConfiguredError,
  type ProviderTestResult,
  type ResolvedProvider,
} from './types.js';

/**
 * Repair JSON truncated by a model hitting its output limit: close an open
 * string, drop a dangling key/colon/comma, remove trailing commas and close
 * every open bracket in stack order. Best-effort only; callers still validate
 * the parsed shape, and generateJson retries once if this fails.
 */
export function repairTruncatedJson(candidate: string): string {
  let text = candidate.trim();
  const stripDangling = (t: string): string => {
    for (;;) {
      const stripped = t
        .replace(/,\s*"[^"\\]*(?:\\.[^"\\]*)*"\s*:?\s*$/, '')
        .replace(/[{,]\s*"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*$/, (m) =>
          m.startsWith('{') ? '{' : '',
        )
        .replace(/,\s*$/, '');
      if (stripped === t) return t;
      t = stripped;
    }
  };
  text = stripDangling(text);
  const scan = (t: string) => {
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    let stringStart = -1;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        stringStart = i;
      } else if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ']') stack.pop();
    }
    return { stack, inString, escaped, stringStart };
  };
  let state = scan(text);
  if (state.inString) {
    const before = text.slice(0, state.stringStart).trimEnd();
    const prev = before[before.length - 1];
    if (
      (prev === '{' || prev === ',') &&
      state.stack[state.stack.length - 1] === '{'
    ) {
      // Truncated mid-key: drop the partial key entirely.
      text = stripDangling(before.replace(/,\s*$/, ''));
    } else {
      if (state.escaped) text += '\\';
      text += '"';
    }
    state = scan(text);
  }
  text = text.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
  const stack = [...state.stack];
  while (stack.length > 0) {
    text += stack.pop() === '{' ? '}' : ']';
  }
  return text;
}

/**
 * Repair common malformed model JSON without inventing content: raw
 * newlines/control chars inside strings, invalid escapes, single-quoted
 * strings, unquoted keys, JS comments, Python literals and missing or
 * trailing commas. Only used after strict JSON.parse has failed; callers
 * still schema-validate, so a repaired-but-wrong shape is rejected.
 */
export function repairMalformedJson(candidate: string): string {
  const src = candidate.replace(/^\uFEFF/, '');
  let out = '';
  let i = 0;
  const isWs = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
  while (i < src.length) {
    const ch = src[i];
    // Comments outside strings.
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    // Double- or single-quoted string -> strict JSON string.
    if (ch === '"' || ch === "'" || ch === '“') {
      const quote = ch;
      const close = quote === '“' ? '”' : quote;
      i++;
      let value = '';
      while (i < src.length) {
        const c = src[i];
        if (c === '\\') {
          const next = src[i + 1] ?? '';
          if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
            value += src.slice(i, i + 6); i += 6;
          } else if ('"\\/bfnrt'.includes(next)) {
            value += `\\${next}`; i += 2;
          } else if (next === "'") {
            value += "'"; i += 2;
          } else if (next === '\n' || next === '\r') {
            i += next === '\r' && src[i + 2] === '\n' ? 3 : 2; // line continuation
          } else if (next) {
            value += `\\\\${next}`; i += 2; // invalid escape: keep literal chars
          } else i++;
          continue;
        }
        if (c === close) { i++; break; }
        if (c === '\n') { value += '\\n'; i++; continue; }
        if (c === '\r') { value += '\\r'; i++; continue; }
        if (c === '\t') { value += '\\t'; i++; continue; }
        if (c.charCodeAt(0) < 0x20) { value += `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`; i++; continue; }
        if (c === '"' && quote !== '"') { value += '\\"'; i++; continue; }
        value += c; i++;
      }
      out += `"${value}"`;
      continue;
    }
    // Bare word: Python literals, or an unquoted key before ':'.
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_$-]/.test(src[j])) j++;
      const word = src.slice(i, j);
      let k = j;
      while (k < src.length && isWs(src[k])) k++;
      if (word === 'True') out += 'true';
      else if (word === 'False') out += 'false';
      else if (word === 'None' || word === 'undefined' || word === 'NaN' || word === 'Infinity') out += 'null';
      else if (src[k] === ':') out += `"${word}"`;
      else out += word;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  // Missing/trailing commas, scanned string-aware so string contents
  // (code snippets!) are never rewritten.
  let fixed = '';
  let prev = ''; // last significant token kind: value | { [ , :
  for (let j = 0; j < out.length;) {
    const c = out[j];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { fixed += c; j++; continue; }
    if (c === '"') {
      if (prev === 'value') fixed += ',';
      let k = j + 1;
      while (k < out.length) {
        if (out[k] === '\\') { k += 2; continue; }
        if (out[k] === '"') { k++; break; }
        k++;
      }
      fixed += out.slice(j, k); j = k; prev = 'value'; continue;
    }
    if (c === '{' || c === '[') {
      if (prev === 'value') fixed += ',';
      fixed += c; j++; prev = c; continue;
    }
    if (c === '}' || c === ']') {
      fixed = fixed.replace(/,\s*$/, '');
      fixed += c; j++; prev = 'value'; continue;
    }
    if (c === ',' || c === ':') { fixed += c; j++; prev = c; continue; }
    // Number / literal / bare word token.
    let k = j;
    while (k < out.length && !' \t\n\r{}[],:"'.includes(out[k])) k++;
    if (prev === 'value') fixed += ',';
    fixed += out.slice(j, k); j = k; prev = 'value';
  }
  return fixed;
}

function firstBalancedJson(candidate: string): string | null {
  const start = candidate.search(/[{[]/);
  if (start === -1) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      stack.pop();
      if (stack.length === 0) return candidate.slice(start, i + 1);
    }
  }
  return candidate.slice(start); // truncated: caller repairs it
}

export function extractJsonObject<T>(raw: string): T {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i);
  const candidate = (fencedMatch ? fencedMatch[1] : trimmed).trim();
  const balanced = firstBalancedJson(candidate);
  const attempts = [
    candidate,
    balanced,
    balanced ? repairMalformedJson(balanced) : null,
    repairMalformedJson(candidate),
    balanced ? repairTruncatedJson(repairMalformedJson(balanced)) : null,
    repairTruncatedJson(repairMalformedJson(candidate)),
    balanced ? repairTruncatedJson(balanced) : null,
    repairTruncatedJson(candidate),
  ].filter((a): a is string => Boolean(a));
  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt) as T;
    } catch {
      // try the next, more repaired, candidate
    }
  }
  throw new Error(`Model did not return valid JSON: ${trimmed.slice(0, 200)}`);
}


export type ProviderErrorKind = 'rate_limit' | 'transient' | 'json' | 'auth' | 'no_credit' | 'fatal';

/** Classify a provider failure to decide fallback vs fail-fast. */
export function classifyProviderError(message: string): ProviderErrorKind {
  if (/json_validate_failed|not valid.*json|invalid json|failed to parse/i.test(message)) return 'json';
  // No-credit / billing failures never recover within a run (OpenAI 429
  // "no credits", Anthropic 400 "credit balance too low", SambaNova/HF 402
  // payment required, OpenRouter "unavailable for free"). Check before
  // rate_limit: OpenAI reports empty balance as 429, and retrying it with
  // backoff on every task is what stretched daily runs past 20 minutes.
  if (/\b402\b|no credits|insufficient[_ ]?(quota|balance|credits?)|credit balance|payment[_ ]method[_ ]required|payment required|add a card|billing|unavailable for free|balance_units\W+0/i.test(message)) return 'no_credit';
  if (/\b429\b|rate limit|quota|too many requests|tokens per minute|requests per/i.test(message)) return 'rate_limit';
  if (/\b401\b|\b403\b|invalid api key|unauthorized|authentication/i.test(message)) return 'auth';
  if (/\b408\b|\b5\d\d\b|timeout|timed out|overloaded|high demand|unavailable|ECONNRESET|ETIMEDOUT|fetch failed|network|abort/i.test(message)) return 'transient';
  return 'fatal';
}

/** Lightweight schema check: required keys + declared primitive types. */
export function validateJsonAgainstSchema(
  data: unknown,
  schema: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  const type = schema.type as string | undefined;
  if (type === 'object' && (typeof data !== 'object' || data === null || Array.isArray(data))) {
    return ['expected a JSON object'];
  }
  if (type === 'array' && !Array.isArray(data)) return ['expected a JSON array'];
  if (type === 'object' && data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
        errors.push(`missing required field "${key}"`);
      }
    }
    const props = (schema.properties ?? {}) as Record<string, { type?: string }>;
    for (const [key, spec] of Object.entries(props)) {
      const v = obj[key];
      if (v === undefined || v === null || !spec.type) continue;
      const ok =
        spec.type === 'array' ? Array.isArray(v)
        : spec.type === 'object' ? typeof v === 'object' && !Array.isArray(v)
        : spec.type === 'integer' || spec.type === 'number' ? typeof v === 'number'
        : typeof v === spec.type;
      if (!ok) errors.push(`field "${key}" must be ${spec.type}`);
    }
  }
  return errors;
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Thrown before any provider call when the token budget is exhausted. */
export class TokenBudgetExceededError extends Error {
  readonly code = 'TOKEN_BUDGET_EXCEEDED';
  readonly statusCode = 429;
  constructor(
    readonly limit: number,
    readonly usedTokens: number,
    readonly estimatedTokens: number,
  ) {
    super(
      `Token budget hard stop: ${usedTokens} tokens already used ` +
        `(durable accounting; restarting does not reset it), ` +
        `next call estimated at ${estimatedTokens}, limit is ${limit}. ` +
        'Raise the workspace tokenBudgetLimit (or VYNTHERYX_TOKEN_BUDGET_LIMIT) to continue.',
    );
    this.name = 'TokenBudgetExceededError';
  }
}

export interface TokenBudgetStatus {
  limit: number;
  usedTokens: number;
  remainingTokens: number;
  source: 'env' | 'workspace-setting' | 'default';
  /**
   * 'durable-sqlite': usedTokens comes from token_usage_events and
   * survives restarts. 'per-process': durable store unavailable
   * (e.g. a partial test double), so only this process is counted.
   */
  accounting: 'durable-sqlite' | 'per-process';
  /** Workspace the totals are scoped to; null = all workspaces. */
  workspaceId: string | null;
  /** Durable total behind usedTokens; null when per-process only. */
  durableUsedTokens: number | null;
  /** Tokens spent by this process since it started (telemetry). */
  processUsedTokens: number;
}

/**
 * Optional per-call attribution for durable accounting. Callers that
 * know their workspace/agent/source should pass these; unattributed
 * calls are still recorded (agent 'unattributed', source 'gateway',
 * default workspace) so the budget hard stop never under-counts.
 */
export interface UsageAttribution {
  workspaceId?: string | null;
  agentId?: string | null;
  source?: string | null;
}

export interface AgentUsageAggregate {
  agentId: string;
  source: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costIsEstimate: true;
  lastAt: string | null;
}

export interface ProviderUsageMetrics {
  requests: number;
  failures: number;
  rateLimits: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  /** Where the durable fields below come from (see TokenBudgetStatus). */
  accounting: 'durable-sqlite' | 'per-process';
  /** Pricing is an indicative estimate, never provider billing truth. */
  pricing: 'estimate';
  pricingNote: string;
  /** Restart-safe totals from token_usage_events; null if unavailable. */
  durable: {
    calls: number;
    tokensIn: number;
    tokensOut: number;
    totalTokens: number;
    estimatedCostUsd: number;
    costIsEstimate: true;
    firstAt: string | null;
    lastAt: string | null;
  } | null;
  /**
   * Per-agent cost aggregation (durable when available, else this
   * process). Aggregates only — no prompts, responses or keys.
   */
  byAgent: AgentUsageAggregate[];
  /** Successful calls whose durable write failed (counted in-process). */
  durableWriteFailures: number;
  byProvider: Record<
    string,
    {
      requests: number;
      failures: number;
      tokensIn: number;
      tokensOut: number;
      estimatedCostUsd: number;
      lastModel: string;
    }
  >;
}

/**
 * Indicative per-model rates, USD per 1M tokens [in, out]. Estimates only:
 * free tiers often cost $0 and providers change pricing, so the UI labels
 * every figure "estimated". Unknown models fall back to a labelled blend.
 */
const MODEL_COST_RATES: Array<[RegExp, number, number]> = [
  [/gpt-oss/i, 0.15, 0.6],
  [/llama-3\.3-70b|llama-3\.1-70b/i, 0.59, 0.79],
  [/llama-3\.1-8b|llama-3\.2/i, 0.05, 0.08],
  [/gemini.*flash/i, 0.3, 2.5],
  [/gemini/i, 1.25, 10],
  [/gpt-4o-mini/i, 0.15, 0.6],
  [/gpt-4o/i, 2.5, 10],
  [/gpt-4\.1-mini/i, 0.4, 1.6],
  [/gpt-4\.1/i, 2, 8],
  [/claude.*haiku/i, 1, 5],
  [/claude.*sonnet/i, 3, 15],
  [/claude.*opus/i, 15, 75],
  [/mistral.*small/i, 0.1, 0.3],
  [/mistral|mixtral/i, 0.7, 0.7],
  [/qwen/i, 0.2, 0.6],
  [/muse-spark.*contributor/i, 0.1, 0.2],
  [/muse-spark/i, 1.25, 4.25],
  [/openrouter\/free|:free$/i, 0, 0],
];
export function estimateCallCostUsd(
  providerType: ProviderType,
  tokensIn: number,
  tokensOut: number,
  model = '',
): number {
  if (providerType === 'ollama') return 0;
  const hit = MODEL_COST_RATES.find(([re]) => re.test(model));
  const [inPerM, outPerM] = hit
    ? [hit[1], hit[2]]
    : providerType === 'gemini' ? [0.25, 1] : [1.5, 5];
  return Number(((tokensIn * inPerM + tokensOut * outPerM) / 1_000_000).toFixed(6));
}

export class ModelGateway {
  private readonly adapters: Record<ProviderType, ProviderAdapter>;
  private readonly telemetry: Omit<
    ProviderUsageMetrics,
    'accounting' | 'pricing' | 'pricingNote' | 'durable' | 'byAgent' | 'durableWriteFailures'
  > = {
    requests: 0,
    failures: 0,
    rateLimits: 0,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostUsd: 0,
    avgLatencyMs: 0,
    byProvider: {},
  };
  private totalLatencyMs = 0;
  /** This process's per-agent buckets (fallback when durable is absent). */
  private readonly processByAgent = new Map<string, AgentUsageAggregate>();
  /** Tokens this process successfully persisted (avoids double-counting). */
  private persistedProcessTokens = 0;
  private durableWriteFailures = 0;
  /** providerId -> epoch ms until which it is skipped (always finite). */
  private readonly providerCooldownUntil = new Map<string, number>();

  constructor(
    private readonly store: VyntheryxStore,
    private readonly config: AppConfig,
    customAdapters?: Partial<Record<ProviderType, ProviderAdapter>>,
    private readonly sleepFn: (ms: number) => Promise<void> = sleepMs,
    private readonly providerTimeoutMs = 90_000,
  ) {
    this.adapters = {
      gemini: customAdapters?.gemini ?? new GeminiAdapter(),
      openai: customAdapters?.openai ?? new OpenAICompatibleAdapter(),
      anthropic: customAdapters?.anthropic ?? new AnthropicAdapter(),
      ollama: customAdapters?.ollama ?? new OllamaAdapter(),
    };
  }

  listAllProviders(): ProviderDTO[] {
    const dbProviders = this.store.listProviders();
    const envProviders = this.getEnvironmentProviders().map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      baseUrl: p.baseUrl,
      hasApiKey: Boolean(p.apiKey),
      maskedKey: p.apiKey ? `${p.apiKey.slice(0, 4)}••••${p.apiKey.slice(-4)}` : null,
      defaultModel: p.defaultModel,
      isDefault: dbProviders.length === 0 && p.id === this.getEnvironmentProviders()[0]?.id,
      source: 'environment' as const,
      lastTestedAt: null,
      lastTestStatus: null,
      lastTestMessage: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    }));
    return [...dbProviders, ...envProviders];
  }

  getEnvironmentProviders(): ResolvedProvider[] {
    const list: ResolvedProvider[] = [];
    // Groq first: preferred free provider (no training on inputs/outputs,
    // zero-data-retention available). Uses the OpenAI-compatible adapter.
    if (this.config.envProviders.groqApiKey) {
      list.push({
        id: 'env_groq',
        name: 'Groq (.env)',
        type: 'openai',
        baseUrl: this.config.envProviders.groqBaseUrl,
        apiKey: this.config.envProviders.groqApiKey,
        defaultModel: this.config.envProviders.groqModel,
        source: 'environment',
      });
    }
    if (this.config.envProviders.geminiApiKey) {
      list.push({
        id: 'env_gemini',
        name: 'Google Gemini (.env)',
        type: 'gemini',
        baseUrl: null,
        apiKey: this.config.envProviders.geminiApiKey,
        defaultModel: this.config.envProviders.geminiModel || 'gemini-4-hydrogen',
        source: 'environment',
      });
    }
    // OpenAI-compatible fallbacks: OpenRouter free router first, then the rest.
    const compat: Array<[string, string, string | undefined, string, string]> = [
      ['env_openrouter', 'OpenRouter (.env)', this.config.envProviders.openrouterApiKey,
       this.config.envProviders.openrouterBaseUrl || 'https://openrouter.ai/api/v1',
       this.config.envProviders.openrouterModel || 'openrouter/free'],
      ['env_cerebras', 'Cerebras (.env)', this.config.envProviders.cerebrasApiKey,
       this.config.envProviders.cerebrasBaseUrl || 'https://api.cerebras.ai/v1',
       this.config.envProviders.cerebrasModel || 'llama-3.3-70b'],
      ['env_mistral', 'Mistral (.env)', this.config.envProviders.mistralApiKey,
       this.config.envProviders.mistralBaseUrl || 'https://api.mistral.ai/v1',
       this.config.envProviders.mistralModel || 'mistral-small-latest'],
      ['env_together', 'Together (.env)', this.config.envProviders.togetherApiKey,
       this.config.envProviders.togetherBaseUrl || 'https://api.together.xyz/v1',
       this.config.envProviders.togetherModel || 'meta-llama/Llama-3.3-70B-Instruct-Turbo'],
      ['env_sambanova', 'SambaNova (.env)', this.config.envProviders.sambanovaApiKey,
       this.config.envProviders.sambanovaBaseUrl || 'https://api.sambanova.ai/v1',
       this.config.envProviders.sambanovaModel || 'Meta-Llama-3.3-70B-Instruct'],
      ['env_huggingface', 'HuggingFace (.env)', this.config.envProviders.huggingfaceApiKey,
       this.config.envProviders.huggingfaceBaseUrl || 'https://router.huggingface.co/v1',
       this.config.envProviders.huggingfaceModel || 'meta-llama/Llama-3.3-70B-Instruct'],
    ];
    for (const [id, name, apiKey, baseUrl, defaultModel] of compat) {
      if (apiKey) list.push({ id, name, type: 'openai', baseUrl, apiKey, defaultModel, source: 'environment' });
    }
    // Paid/no-credit-prone providers last: free tiers first. Meta Model
    // API is pay-as-you-go, so it sits here, not with the free fallbacks.
    if (this.config.envProviders.metaApiKey) {
      list.push({
        id: 'env_meta',
        name: 'Meta Model API (.env)',
        type: 'openai',
        baseUrl: this.config.envProviders.metaBaseUrl || 'https://api.meta.ai/v1',
        apiKey: this.config.envProviders.metaApiKey,
        defaultModel: this.config.envProviders.metaModel || 'muse-spark-1.3',
        source: 'environment',
      });
    }
    if (this.config.envProviders.openaiApiKey) {
      list.push({
        id: 'env_openai',
        name: 'OpenAI (.env)',
        type: 'openai',
        baseUrl: this.config.envProviders.openaiBaseUrl,
        apiKey: this.config.envProviders.openaiApiKey,
        defaultModel: this.config.envProviders.openaiModel || 'gpt-4o',
        source: 'environment',
      });
    }
    if (this.config.envProviders.anthropicApiKey) {
      list.push({
        id: 'env_anthropic',
        name: 'Anthropic (.env)',
        type: 'anthropic',
        baseUrl: null,
        apiKey: this.config.envProviders.anthropicApiKey,
        defaultModel: 'claude-sonnet-4-20250514',
        source: 'environment',
      });
    }
    return list;
  }

  resolveProvider(providerId?: string | null): ResolvedProvider {
    if (providerId) {
      const dbMatch = this.store.getProviderSecret(providerId);
      if (dbMatch) {
        return {
          id: dbMatch.id,
          name: dbMatch.name,
          type: dbMatch.type,
          baseUrl: dbMatch.baseUrl,
          apiKey: dbMatch.apiKey,
          defaultModel: dbMatch.defaultModel,
          source: 'database',
        };
      }
      const envMatch = this.getEnvironmentProviders().find(
        (p) => p.id === providerId,
      );
      if (envMatch) return envMatch;
    }

    const dbDefault = this.store.getDefaultProviderSecret();
    if (dbDefault) {
      return {
        id: dbDefault.id,
        name: dbDefault.name,
        type: dbDefault.type,
        baseUrl: dbDefault.baseUrl,
        apiKey: dbDefault.apiKey,
        defaultModel: dbDefault.defaultModel,
        source: 'database',
      };
    }

    const envFirst = this.getEnvironmentProviders()[0];
    if (envFirst) return envFirst;

    throw new ProviderNotConfiguredError();
  }

  /** True when an env provider with this id has a key configured. */
  hasEnvironmentProvider(providerId: string): boolean {
    return this.getEnvironmentProviders().some((p) => p.id === providerId);
  }

  /** True while a provider is circuit-broken (no-credit/auth/cooldown). */
  isProviderCoolingDown(providerId: string): boolean {
    return (this.providerCooldownUntil.get(providerId) ?? 0) > Date.now();
  }

  hasConfiguredProvider(): boolean {
    try {
      this.resolveProvider();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Every provider saved in Providers & Models (database), default first.
   * Previously only the default DB provider joined the fallback chain, so
   * extra APIs a user added in the UI were silently never tried.
   */
  getDatabaseProviders(): ResolvedProvider[] {
    try {
      if (typeof this.store.listProviders !== 'function') return [];
      const out: ResolvedProvider[] = [];
      for (const dto of this.store.listProviders()) {
        const secret = this.store.getProviderSecret(dto.id);
        if (!secret) continue;
        // Keyless rows (except local Ollama) can only fail auth; skip them
        // instead of burning a fallback slot and a cooldown on each call.
        if (!secret.apiKey && secret.type !== 'ollama') continue;
        out.push({
          id: secret.id,
          name: secret.name,
          type: secret.type,
          baseUrl: secret.baseUrl,
          apiKey: secret.apiKey,
          defaultModel: secret.defaultModel,
          source: 'database',
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Primary provider first, then other Providers & Models entries, then env fallbacks Groq->Gemini->OpenRouter(free)->Cerebras->Mistral->Together->SambaNova->HuggingFace->OpenAI->Anthropic. Explicit providerId = no fallback. */
  resolveProviderChain(providerId?: string | null, excludeIds: string[] = []): ResolvedProvider[] {
    const primary = this.resolveProvider(providerId);
    const chain = providerId
      ? [primary]
      : [primary, ...this.getDatabaseProviders(), ...this.getEnvironmentProviders()];
    const seen = new Set<string>();
    return chain.filter((p) => {
      if (seen.has(p.id) || excludeIds.includes(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }

  /** Resolve an attribution workspace to a row that exists (or default). */
  private resolveAttributionWorkspace(requested?: string | null): string | null {
    try {
      if (typeof this.store.resolveWorkspaceId === 'function') {
        return this.store.resolveWorkspaceId(requested ?? null);
      }
      return this.store.listWorkspaces()[0]?.id ?? null;
    } catch {
      return null;
    }
  }

  /** Durable totals, or null when the store cannot provide them. */
  private durableTotals(workspaceId: string | null) {
    try {
      if (typeof this.store.getTokenUsageTotals !== 'function') return null;
      return this.store.getTokenUsageTotals(workspaceId);
    } catch {
      return null;
    }
  }

  /**
   * Token-budget hard stop (#126, durable): every generate/generateJson
   * call funnels through here, so checking before the provider chain
   * covers all call paths. Limit = VYNTHERYX_TOKEN_BUDGET_LIMIT when
   * set, else the workspace tokenBudgetLimit setting. Used tokens come
   * from token_usage_events (SQLite), so the cap survives restarts;
   * this process's not-yet-persisted tokens are added on top so a
   * failed durable write can never silently widen the budget. Only
   * when the durable store is unavailable does it fall back to
   * per-process telemetry, labelled as such. Cost figures remain
   * estimates, never billing truth.
   *
   * Scope: with a workspaceId, that workspace's durable total and
   * setting; without one, the host-wide durable total against the
   * env limit or the first workspace's setting.
   */
  getTokenBudgetStatus(workspaceId?: string | null): TokenBudgetStatus {
    const scopedWorkspaceId = workspaceId
      ? this.resolveAttributionWorkspace(workspaceId)
      : null;
    let limit = 2_500_000;
    let source: TokenBudgetStatus['source'] = 'default';
    if (this.config.tokenBudgetLimit > 0) {
      limit = this.config.tokenBudgetLimit;
      source = 'env';
    } else {
      try {
        const wsId = scopedWorkspaceId ?? this.store.listWorkspaces()[0]?.id;
        if (wsId) {
          limit = this.store.getWorkspaceSettings(wsId).tokenBudgetLimit;
          source = 'workspace-setting';
        }
      } catch {
        // Settings unreadable: keep the default ceiling, still enforced.
      }
    }
    const processUsedTokens = this.telemetry.tokensIn + this.telemetry.tokensOut;
    const durable = this.durableTotals(scopedWorkspaceId);
    if (!durable) {
      return {
        limit,
        usedTokens: processUsedTokens,
        remainingTokens: Math.max(0, limit - processUsedTokens),
        source,
        accounting: 'per-process',
        workspaceId: scopedWorkspaceId,
        durableUsedTokens: null,
        processUsedTokens,
      };
    }
    // Durable already includes this process's persisted calls; add only
    // the unpersisted remainder (failed writes) to avoid double-counting.
    // For a workspace-scoped status the process remainder is still added
    // in full: conservative (may block slightly early after a write
    // failure), never permissive.
    const unpersisted = Math.max(0, processUsedTokens - this.persistedProcessTokens);
    const usedTokens = durable.totalTokens + unpersisted;
    return {
      limit,
      usedTokens,
      remainingTokens: Math.max(0, limit - usedTokens),
      source,
      accounting: 'durable-sqlite',
      workspaceId: scopedWorkspaceId,
      durableUsedTokens: durable.totalTokens,
      processUsedTokens,
    };
  }

  private assertTokenBudget(options: {
    messages: GenerateOptions['messages'];
    systemInstruction?: string;
    maxTokens?: number;
    workspaceId?: string | null;
  }): void {
    // An env limit is a host-wide cap, so it is checked against the
    // global durable total even for workspace-attributed calls.
    const { limit, usedTokens } = this.getTokenBudgetStatus(
      this.config.tokenBudgetLimit > 0 ? null : options.workspaceId,
    );
    if (limit <= 0) return; // explicit 0 in settings = operator disabled the cap
    const promptChars =
      (options.systemInstruction?.length ?? 0) +
      options.messages.reduce(
        (n, m) => n + ('content' in m && typeof m.content === 'string' ? m.content.length : 0),
        0,
      );
    const estimatedTokens = Math.ceil(promptChars / 4) + (options.maxTokens ?? 1024);
    if (usedTokens + estimatedTokens > limit) {
      throw new TokenBudgetExceededError(limit, usedTokens, estimatedTokens);
    }
  }

  async generate(
    options: Omit<GenerateOptions, 'model'> &
      UsageAttribution & {
        providerId?: string | null;
        model?: string | null;
        taskComplexity?: 'low' | 'medium' | 'high';
        excludeProviderIds?: string[];
      },
  ): Promise<GenerateResult & { provider: ResolvedProvider }> {
    this.assertTokenBudget(options);
    const fullChain = this.resolveProviderChain(options.providerId, options.excludeProviderIds ?? []);
    if (fullChain.length === 0) throw new ProviderNotConfiguredError();
    // Circuit breaker: a provider that already said no-credit/auth (or is in
    // rate-limit cooldown) is skipped instead of re-failing on every task.
    // Explicit providerId always tries (caller asked for that provider).
    const now = Date.now();
    let chain = options.providerId
      ? fullChain
      : fullChain.filter((p) => (this.providerCooldownUntil.get(p.id) ?? 0) <= now);
    // Smart provider router (opt out VYNTHERYX_SMART_ROUTER=0): reorder
    // inside the free-first fallback by task complexity. Explicit
    // providerId and the circuit breaker above always win.
    if (!options.providerId && advancedFeatureEnabled('smart-router')) {
      const promptChars = options.messages.reduce(
        (n, m) => n + ('content' in m ? m.content.length : 0),
        0,
      );
      const decision = routeProvider({
        title: options.messages
          .map((m) => ('content' in m ? m.content : ''))
          .join(' ')
          .slice(0, 300),
        promptChars,
        complexity: options.taskComplexity,
        availableProviderIds: chain.map((p) => p.id),
      });
      const rank = new Map(decision.preferredOrder.map((id, i) => [id, i]));
      // Pin the resolved primary first: the router only knows env ids, so
      // an unpinned sort silently demoted a Providers & Models default
      // (and every other DB provider) behind env fallbacks.
      const primaryId = chain[0]?.id;
      chain = [...chain].sort((a, b) => {
        if (a.id === primaryId) return -1;
        if (b.id === primaryId) return 1;
        return (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99);
      });
      if (decision.complexity === 'low' && options.maxTokens === undefined) {
        options = { ...options, maxTokens: decision.maxTokens };
      }
    }
    if (chain.length === 0) {
      const retryAts = fullChain
        .map((p) => this.providerCooldownUntil.get(p.id) ?? 0)
        .filter((t) => Number.isFinite(t) && t > now);
      const retryHint = retryAts.length
        ? ` Soonest retry in ~${Math.max(1, Math.ceil((Math.min(...retryAts) - now) / 1000))}s.`
        : '';
      // The live-host trap behind "I added so many APIs": keys saved only
      // as GitHub Actions secrets are invisible to this server process.
      const singleHint = fullChain.length === 1
        ? ` Only 1 provider is configured on this host (${fullChain[0].name}); ` +
          'fallback keys must be in this server\'s environment (e.g. Render env vars: ' +
          'GEMINI_API_KEY, OPENROUTER_API_KEY, CEREBRAS_API_KEY, MISTRAL_API_KEY) ' +
          'or saved in Providers & Models — GitHub Actions secrets alone do not reach this server.'
        : '';
      throw new Error(
        `All AI providers are in cooldown / out of credit (${fullChain.map((p) => p.name).join(' -> ')}); ` +
        `add credit or wait for rate limits to reset.${retryHint}${singleHint}`,
      );
    }
    const failures: string[] = [];
    for (let i = 0; i < chain.length; i++) {
      const provider = chain[i];
      const adapter = this.adapters[provider.type];
      // A caller-named model only applies to the primary; fallbacks use
      // their own default model (names differ per provider).
      const model = (i === 0 && options.model) || provider.defaultModel;
      const bucket = this.bucketFor(provider, model);
      try {
        const result = await this.generateWithTimeout(adapter, provider, { ...options, model });
        return this.recordSuccessTelemetry(provider, bucket, result, options);
      } catch (err) {
        this.telemetry.failures++;
        bucket.failures++;
        const msg = err instanceof Error ? err.message : String(err);
        const kind = classifyProviderError(msg);
        if (kind === 'rate_limit') this.telemetry.rateLimits++;
        failures.push(`${provider.name}: ${msg.slice(0, 160)}`);
        // Gemini: try its other models before leaving the provider.
        if (provider.type === 'gemini' && !options.model && kind !== 'auth' && kind !== 'fatal' && kind !== 'no_credit') {
          let recovered: (GenerateResult & { provider: ResolvedProvider }) | null = null;
          for (const fallbackModel of RECOMMENDED_GEMINI_MODELS) {
            if (fallbackModel === model) continue;
            const b2 = this.bucketFor(provider, fallbackModel);
            try {
              const retryRes = await this.generateWithTimeout(adapter, provider, { ...options, model: fallbackModel });
              recovered = this.recordSuccessTelemetry(provider, b2, retryRes, options);
              break;
            } catch {
              this.telemetry.failures++;
              b2.failures++;
            }
          }
          if (recovered) return recovered;
        }
        if (kind === 'no_credit' || kind === 'auth') {
          // Long but finite: Infinity meant one misclassified 401/402/403
          // (or a key later fixed in Providers & Models) disabled the
          // provider until the whole process restarted.
          this.providerCooldownUntil.set(provider.id, Date.now() + 30 * 60_000);
        } else if (kind === 'rate_limit') {
          this.providerCooldownUntil.set(provider.id, Date.now() + 60_000);
        } else if (kind === 'transient') {
          this.providerCooldownUntil.set(provider.id, Date.now() + 15_000);
        }
        if (kind === 'fatal' && chain.length === 1) throw err;
        if (i < chain.length - 1 && (kind === 'rate_limit' || kind === 'transient')) {
          // Short bounded backoff only where waiting can help; dead
          // (no-credit/auth/fatal) providers fall through immediately.
          await this.sleepFn(Math.min(250 * 2 ** i, 1000));
        }
      }
    }
    throw new Error(
      `All AI providers failed (${chain.map((p) => p.name).join(' -> ')}): ${failures.join(' | ')}`,
    );
  }

  /** Per-provider hard timeout so one hung provider cannot stall the chain. */
  private async generateWithTimeout(
    adapter: ProviderAdapter,
    provider: ResolvedProvider,
    options: GenerateOptions & { model: string },
  ): Promise<GenerateResult> {
    const timeoutMs = options.timeoutMs ?? this.providerTimeoutMs;
    if (!timeoutMs || timeoutMs <= 0) return adapter.generate(provider, options);
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', onCallerAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        adapter.generate(provider, { ...options, signal: controller.signal }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(`Provider ${provider.name} timeout after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  private bucketFor(provider: ResolvedProvider, model: string) {
    this.telemetry.requests++;
    const bucket =
      this.telemetry.byProvider[provider.name] ??
      (this.telemetry.byProvider[provider.name] = {
        requests: 0, failures: 0, tokensIn: 0, tokensOut: 0,
        estimatedCostUsd: 0, lastModel: model,
      });
    bucket.requests++;
    bucket.lastModel = model;
    return bucket;
  }

  private recordSuccessTelemetry(
    provider: ResolvedProvider,
    pBucket: {
      requests: number;
      failures: number;
      tokensIn: number;
      tokensOut: number;
      estimatedCostUsd: number;
      lastModel: string;
    },
    result: GenerateResult,
    attribution: UsageAttribution = {},
  ): GenerateResult & { provider: ResolvedProvider } {
    // A success proves the provider is back; never keep skipping it.
    this.providerCooldownUntil.delete(provider.id);
    this.telemetry.tokensIn += result.tokensIn;
    this.telemetry.tokensOut += result.tokensOut;
    this.totalLatencyMs += result.latencyMs;
    this.telemetry.avgLatencyMs = Math.round(
      this.totalLatencyMs / Math.max(1, this.telemetry.requests),
    );
    const model = result.model || provider.defaultModel;
    const cost = estimateCallCostUsd(
      provider.type,
      result.tokensIn,
      result.tokensOut,
      model,
    );
    this.telemetry.estimatedCostUsd = Number(
      (this.telemetry.estimatedCostUsd + cost).toFixed(6),
    );
    pBucket.tokensIn += result.tokensIn;
    pBucket.tokensOut += result.tokensOut;
    pBucket.estimatedCostUsd = Number(
      (pBucket.estimatedCostUsd + cost).toFixed(6),
    );
    // Per-agent bucket for this process (durable aggregation is read
    // back from SQLite in getUsageMetrics when available).
    const agentId = attribution.agentId?.trim() || 'unattributed';
    const source = attribution.source?.trim() || 'gateway';
    const agentKey = `${agentId}\u0000${source}`;
    const agentBucket =
      this.processByAgent.get(agentKey) ??
      ({
        agentId, source, calls: 0, tokensIn: 0, tokensOut: 0,
        totalTokens: 0, estimatedCostUsd: 0, costIsEstimate: true,
        lastAt: null,
      } satisfies AgentUsageAggregate);
    agentBucket.calls++;
    agentBucket.tokensIn += result.tokensIn;
    agentBucket.tokensOut += result.tokensOut;
    agentBucket.totalTokens = agentBucket.tokensIn + agentBucket.tokensOut;
    agentBucket.estimatedCostUsd = Number(
      (agentBucket.estimatedCostUsd + cost).toFixed(6),
    );
    agentBucket.lastAt = new Date().toISOString();
    this.processByAgent.set(agentKey, agentBucket);
    // Durable per-call row. A write failure must not fail a call the
    // provider already completed (and may have billed); it is counted
    // and the tokens stay in the in-process remainder the budget
    // check adds on top of the durable total.
    try {
      if (typeof this.store.recordTokenUsage === 'function') {
        this.store.recordTokenUsage({
          workspaceId: this.resolveAttributionWorkspace(attribution.workspaceId),
          providerId: provider.id,
          providerName: provider.name,
          providerType: provider.type,
          model,
          agentId,
          source,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          estimatedCostUsd: cost,
          latencyMs: result.latencyMs,
        });
        this.persistedProcessTokens += result.tokensIn + result.tokensOut;
      }
    } catch {
      this.durableWriteFailures++;
    }
    return { ...result, provider };
  }

  /**
   * Usage metrics for the existing providers/deployment consumers.
   * Top-level counters are this process's telemetry (unchanged);
   * `durable` and `byAgent` are restart-safe aggregates from SQLite
   * when available. Aggregates only: no prompts, responses or keys,
   * and every cost figure is labelled an estimate.
   */
  getUsageMetrics(): ProviderUsageMetrics {
    const durable = this.durableTotals(null);
    let byAgent: AgentUsageAggregate[] | null = null;
    if (durable) {
      try {
        if (typeof this.store.listTokenUsageByAgent === 'function') {
          byAgent = this.store.listTokenUsageByAgent(null);
        }
      } catch {
        byAgent = null;
      }
    }
    if (!byAgent) {
      byAgent = [...this.processByAgent.values()]
        .map((b) => ({ ...b }))
        .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd || b.calls - a.calls);
    }
    return {
      ...this.telemetry,
      accounting: durable ? 'durable-sqlite' : 'per-process',
      pricing: 'estimate',
      pricingNote:
        'Estimated from indicative per-model rates; free tiers often cost $0. Not provider billing truth.',
      durable,
      byAgent,
      durableWriteFailures: this.durableWriteFailures,
      byProvider: structuredClone(this.telemetry.byProvider),
    };
  }

  async generateJson<T>(
    options: Omit<GenerateOptions, 'model'> &
      UsageAttribution & {
        providerId?: string | null;
        model?: string | null;
        jsonSchema: Record<string, unknown>;
      },
  ): Promise<{ data: T; raw: GenerateResult; provider: ResolvedProvider }> {
    // Up to 3 attempts; a provider returning invalid/schema-breaking JSON
    // is excluded next attempt so a different brain tries (fewer repeats
    // of the same mistake), with a stricter reminder naming the errors.
    const excluded: string[] = [];
    // VY-011: schema and provider failures are tracked separately so a
    // later transport failure is never masked by a stale schema error
    // (and vice versa) — the thrown error names the current failure
    // first and carries the earlier one as cause/context.
    let lastSchemaError: Error | null = null;
    let lastProviderError: Error | null = null;
    const combined = (current: Error, earlier: Error | null): Error => {
      if (!earlier || earlier === current) return current;
      const err = new Error(
        `${current.message} (earlier attempt also failed: ${earlier.message.slice(0, 300)})`,
        { cause: earlier },
      );
      (err as Error & { previousError?: Error }).previousError = earlier;
      return err;
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      let res;
      try {
        res = await this.generate({
        ...options,
        excludeProviderIds: excluded,
        maxTokens: attempt === 0 ? options.maxTokens : Math.min(options.maxTokens ?? 2048, 4096),
        messages: attempt === 0 ? options.messages : [
          ...options.messages,
          { role: 'user', content: `Your previous reply was not valid JSON matching the schema (${(lastSchemaError ?? lastProviderError)?.message.slice(0, 200)}). Reply ONLY with compact valid JSON matching the requested schema. No markdown fences, no commentary, keep every string short so the JSON is not truncated.` },
        ],
        });
      } catch (err) {
        // Provider-side JSON failure (Groq json_validate_failed), rate
        // limit and transient errors get bounded retries with backoff
        // (#57); auth/no-credit/fatal never retry.
        const current = err instanceof Error ? err : new Error(String(err));
        const kind = classifyProviderError(current.message);
        if ((kind === 'json' || kind === 'rate_limit' || kind === 'transient') && attempt < 2) {
          lastProviderError = current;
          await this.sleepFn(Math.min(250 * 2 ** attempt, 1000));
          continue;
        }
        throw combined(current, lastSchemaError);
      }
      try {
        const data = extractJsonObject<T>(res.text);
        const errors = validateJsonAgainstSchema(data, options.jsonSchema);
        if (errors.length > 0) {
          throw new Error(`JSON schema validation failed: ${errors.join('; ')}`);
        }
        return { data, raw: res, provider: res.provider };
      } catch (err) {
        lastSchemaError = err instanceof Error ? err : new Error(String(err));
        excluded.push(res.provider.id);
        // Single-provider setups still get one stricter retry on it.
        if (excluded.length > 0 && this.resolveProviderChain(options.providerId, excluded).length === 0) {
          if (attempt >= 1) break;
          excluded.length = 0;
        }
      }
    }
    if (lastSchemaError) throw combined(lastSchemaError, lastProviderError);
    if (lastProviderError) throw lastProviderError;
    throw new Error('Model did not return valid JSON');
  }

  async testProviderById(providerId: string): Promise<ProviderTestResult> {
    const provider = this.resolveProvider(providerId);
    const adapter = this.adapters[provider.type];
    const result = await adapter.testConnection(provider);
    if (provider.source === 'database') {
      this.store.recordProviderTestResult(
        provider.id,
        result.ok ? 'ok' : 'error',
        result.message,
      );
    }
    return result;
  }
}
