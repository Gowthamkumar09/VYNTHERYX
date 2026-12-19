import type {
  ChatToolCall,
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../types.js';
import { ProviderExecutionError } from '../types.js';

export class OllamaAdapter implements ProviderAdapter {
  private baseUrl(provider: ResolvedProvider): string {
    return (provider.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  }

  async generate(
    provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    const start = Date.now();
    const base = this.baseUrl(provider);
    const model = options.model || provider.defaultModel || 'llama3.2';

    const messages: Array<Record<string, unknown>> = [];
    if (options.systemInstruction) {
      messages.push({ role: 'system', content: options.systemInstruction });
    }
    for (const msg of options.messages) {
      if (msg.role === 'user') {
        messages.push({ role: 'user', content: msg.content });
      } else if (msg.role === 'assistant') {
        messages.push({ role: 'assistant', content: msg.content });
      } else if (msg.role === 'tool') {
        messages.push({ role: 'tool', content: msg.content });
      }
    }

    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      options: {
        temperature: options.temperature ?? 0.3,
      },
    };
    if (options.jsonSchema) {
      body.format = options.jsonSchema;
    }
    if (options.tools && options.tools.length > 0) {
      body.tools = options.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    let res: Response;
    try {
      res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProviderExecutionError(
        `Ollama unreachable at ${base}: ${msg}`,
      );
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new ProviderExecutionError(
        `Ollama API (${res.status}): ${errText || res.statusText}`,
      );
    }

    const json = (await res.json()) as {
      message?: {
        content?: string;
        tool_calls?: Array<{
          function?: { name?: string; arguments?: Record<string, unknown> };
        }>;
      };
      prompt_eval_count?: number;
      eval_count?: number;
    };

    const text = json.message?.content ?? '';
    if (text && options.onTextDelta) {
      options.onTextDelta(text);
    }

    const toolCalls: ChatToolCall[] = (json.message?.tool_calls ?? [])
      .filter((tc) => tc.function?.name)
      .map((tc, idx) => ({
        id: `ollama_call_${idx + 1}`,
        name: tc.function!.name!,
        arguments: tc.function!.arguments ?? {},
      }));

    return {
      text,
      thoughtSummary: '',
      toolCalls,
      tokensIn: json.prompt_eval_count ?? 0,
      tokensOut: json.eval_count ?? 0,
      latencyMs: Date.now() - start,
      model,
    };
  }

  async testConnection(provider: ResolvedProvider): Promise<ProviderTestResult> {
    const start = Date.now();
    const base = this.baseUrl(provider);
    try {
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          message: `HTTP ${res.status}: ${res.statusText}`,
        };
      }
      const json = (await res.json()) as {
        models?: Array<{ name: string }>;
      };
      const models = (json.models ?? []).map((m) => m.name);
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected (${models.length} local models available)`,
        availableModels: models,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
