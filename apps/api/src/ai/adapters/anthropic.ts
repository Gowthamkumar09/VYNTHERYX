import type {
  ChatToolCall,
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../types.js';
import { ProviderExecutionError } from '../types.js';

export class AnthropicAdapter implements ProviderAdapter {
  private baseUrl(provider: ResolvedProvider): string {
    return (provider.baseUrl || 'https://api.anthropic.com').replace(
      /\/+$/,
      '',
    );
  }

  async generate(
    provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    if (!provider.apiKey) {
      throw new ProviderExecutionError(
        `Anthropic provider "${provider.name}" is missing an API key.`,
      );
    }

    const start = Date.now();
    const base = this.baseUrl(provider);
    const model =
      options.model || provider.defaultModel || 'claude-sonnet-4-20250514';

    const messages: Array<Record<string, unknown>> = [];
    for (const msg of options.messages) {
      if (msg.role === 'user') {
        messages.push({ role: 'user', content: msg.content });
      } else if (msg.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (msg.content) {
          blocks.push({ type: 'text', text: msg.content });
        }
        for (const tc of msg.toolCalls ?? []) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.arguments,
          });
        }
        messages.push({ role: 'assistant', content: blocks });
      } else if (msg.role === 'tool') {
        messages.push({
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: msg.callId,
              content: msg.content,
            },
          ],
        });
      }
    }

    let systemInstruction = options.systemInstruction || '';
    if (options.jsonSchema) {
      systemInstruction = `${systemInstruction}\n\nRespond ONLY with valid JSON matching this JSON Schema:\n${JSON.stringify(options.jsonSchema)}`.trim();
    }

    const body: Record<string, unknown> = {
      model,
      max_tokens: options.maxTokens ?? 4096,
      messages,
    };
    if (systemInstruction) {
      body.system = systemInstruction;
    }
    if (typeof options.temperature === 'number') {
      body.temperature = options.temperature;
    }
    if (options.tools && options.tools.length > 0) {
      body.tools = options.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': provider.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 90_000)])
        : AbortSignal.timeout(options.timeoutMs ?? 90_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new ProviderExecutionError(
        `Anthropic API (${res.status}): ${errText || res.statusText}`,
      );
    }

    const json = (await res.json()) as {
      content?: Array<{
        type: string;
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    let text = '';
    const toolCalls: ChatToolCall[] = [];
    for (const block of json.content ?? []) {
      if (block.type === 'text' && block.text) {
        text += block.text;
      } else if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id || `call_${toolCalls.length + 1}`,
          name: block.name,
          arguments: block.input ?? {},
        });
      }
    }

    if (text && options.onTextDelta) {
      options.onTextDelta(text);
    }

    return {
      text,
      thoughtSummary: '',
      toolCalls,
      tokensIn: json.usage?.input_tokens ?? 0,
      tokensOut: json.usage?.output_tokens ?? 0,
      latencyMs: Date.now() - start,
      model,
    };
  }

  async testConnection(provider: ResolvedProvider): Promise<ProviderTestResult> {
    const start = Date.now();
    if (!provider.apiKey) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: 'Anthropic API key is empty.',
      };
    }
    try {
      await this.generate(provider, {
        model: provider.defaultModel || 'claude-sonnet-4-20250514',
        messages: [{ role: 'user', content: 'Reply with: READY' }],
        maxTokens: 16,
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: 'Connected to Anthropic Messages API',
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
