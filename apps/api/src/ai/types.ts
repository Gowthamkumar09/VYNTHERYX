import type { ProviderType } from '@vyntheryx/shared';

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | {
      role: 'user' | 'assistant';
      content: string;
      toolCalls?: ChatToolCall[];
    }
  | {
      role: 'tool';
      callId: string;
      name: string;
      content: string;
    };

export interface GenerateOptions {
  model: string;
  systemInstruction?: string;
  messages: ChatMessage[];
  tools?: ToolSchema[];
  temperature?: number;
  maxTokens?: number;
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  /** Per-provider timeout override (ms); gateway default applies otherwise. */
  timeoutMs?: number;
  onTextDelta?: (delta: string) => void;
  onThoughtDelta?: (delta: string) => void;
}

export interface GenerateResult {
  text: string;
  thoughtSummary: string;
  toolCalls: ChatToolCall[];
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  model: string;
  rawInteractionId?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  availableModels?: string[];
}

export interface ResolvedProvider {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string | null;
  apiKey: string;
  defaultModel: string;
  source: 'database' | 'environment';
}

export interface ProviderAdapter {
  generate(
    provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult>;
  testConnection(provider: ResolvedProvider): Promise<ProviderTestResult>;
}

export class ProviderNotConfiguredError extends Error {
  readonly code = 'UNCONFIGURED_PROVIDER';
  readonly statusCode = 428;

  constructor(
    message = 'No AI model provider is configured. Add an API key in Providers & Models or set GROQ_API_KEY (preferred free provider) / GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / OLLAMA_BASE_URL in .env.',
  ) {
    super(message);
    this.name = 'ProviderNotConfiguredError';
  }
}

export class ProviderExecutionError extends Error {
  readonly code = 'PROVIDER_ERROR';
  readonly statusCode = 502;

  constructor(message: string) {
    super(message);
    this.name = 'ProviderExecutionError';
  }
}
