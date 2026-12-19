import type {
  ChatToolCall,
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../types.js';
import { ProviderExecutionError } from '../types.js';

export class OpenAICompatibleAdapter implements ProviderAdapter {
  private baseUrl(provider: ResolvedProvider): string {
    return (provider.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  }

  async generate(
    provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    const start = Date.now();
    const base = this.baseUrl(provider);
    const model = options.model || provider.defaultModel || 'gpt-4o-mini';

    const messages: Array<Record<string, unknown>> = [];
    if (options.systemInstruction) {
      messages.push({ role: 'system', content: options.systemInstruction });
    }
    for (const msg of options.messages) {
      if (msg.role === 'user') {
        messages.push({ role: 'user', content: msg.content });
      } else if (msg.role === 'assistant') {
        const entry: Record<string, unknown> = {
          role: 'assistant',
          content: msg.content || null,
        };
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          entry.tool_calls = msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          }));
        }
        messages.push(entry);
      } else if (msg.role === 'tool') {
        messages.push({
          role: 'tool',
          tool_call_id: msg.callId,
          content: msg.content,
        });
      }
    }

    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
    };
    if (typeof options.temperature === 'number') {
      body.temperature = options.temperature;
    }
    if (typeof options.maxTokens === 'number') {
      body.max_tokens = options.maxTokens;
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
    if (options.jsonSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'vyntrix_structured_output',
          schema: options.jsonSchema,
        },
      };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (provider.apiKey) {
      headers.Authorization = `Bearer ${provider.apiKey}`;
    }

    const useStream = Boolean(options.onTextDelta) && !options.tools?.length;
    if (useStream) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new ProviderExecutionError(
        `OpenAI-compatible API (${res.status}): ${errText || res.statusText}`,
      );
    }

    if (useStream && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      let tokensIn = 0;
      let tokensOut = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              text += delta;
              options.onTextDelta?.(delta);
            }
            if (parsed.usage) {
              tokensIn = parsed.usage.prompt_tokens ?? tokensIn;
              tokensOut = parsed.usage.completion_tokens ?? tokensOut;
            }
          } catch {
            // ignore partial SSE chunks
          }
        }
      }

      return {
        text,
        thoughtSummary: '',
        toolCalls: [],
        tokensIn,
        tokensOut,
        latencyMs: Date.now() - start,
        model,
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const msg = json.choices?.[0]?.message;
    const text = msg?.content ?? '';
    if (text && options.onTextDelta) {
      options.onTextDelta(text);
    }

    const toolCalls: ChatToolCall[] = (msg?.tool_calls ?? []).map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}') as Record<
          string,
          unknown
        >;
      } catch {
        args = { raw: tc.function.arguments };
      }
      return {
        id: tc.id,
        name: tc.function.name,
        arguments: args,
      };
    });

    return {
      text,
      thoughtSummary: '',
      toolCalls,
      tokensIn: json.usage?.prompt_tokens ?? 0,
      tokensOut: json.usage?.completion_tokens ?? 0,
      latencyMs: Date.now() - start,
      model,
    };
  }

  async testConnection(provider: ResolvedProvider): Promise<ProviderTestResult> {
    const start = Date.now();
    const base = this.baseUrl(provider);
    try {
      const headers: Record<string, string> = {};
      if (provider.apiKey) {
        headers.Authorization = `Bearer ${provider.apiKey}`;
      }
      const res = await fetch(`${base}/models`, { headers });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          latencyMs: Date.now() - start,
          message: `HTTP ${res.status}: ${body || res.statusText}`,
        };
      }
      const json = (await res.json()) as {
        data?: Array<{ id: string }>;
      };
      const models = (json.data ?? []).slice(0, 25).map((m) => m.id);
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected (${models.length} models listed)`,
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
