import { GoogleGenAI, type Interactions } from '@google/genai';
import type {
  ChatToolCall,
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../types.js';
import { ProviderExecutionError } from '../types.js';

export const RECOMMENDED_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

function toInteractionSteps(messages: GenerateOptions['messages']): Interactions.Step[] {
  const steps: Interactions.Step[] = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      steps.push({
        type: 'user_input',
        content: [{ type: 'text', text: msg.content }],
      });
    } else if (msg.role === 'assistant') {
      if (msg.content) {
        steps.push({
          type: 'model_output',
          content: [{ type: 'text', text: msg.content }],
        });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          steps.push({
            type: 'function_call',
            id: tc.id,
            name: tc.name,
            arguments: tc.arguments,
          });
        }
      }
    } else if (msg.role === 'tool') {
      steps.push({
        type: 'function_result',
        call_id: msg.callId,
        name: msg.name,
        result: msg.content,
      });
    }
  }
  return steps;
}

function formatGeminiError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: unknown }).cause;
  const causeMsg =
    cause instanceof Error
      ? ` (${(cause as { code?: string }).code ? `${(cause as { code?: string }).code}: ` : ''}${cause.message})`
      : '';
  return `${err.message}${causeMsg}`;
}

export class GeminiAdapter implements ProviderAdapter {
  async generate(
    provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    if (!provider.apiKey) {
      throw new ProviderExecutionError(
        `Gemini provider "${provider.name}" is missing an API key.`,
      );
    }

    const start = Date.now();
    const ai = new GoogleGenAI({ apiKey: provider.apiKey });
    const model = options.model || provider.defaultModel || 'gemini-4-hydrogen';
    const inputSteps = toInteractionSteps(options.messages);

    const tools: Interactions.Tool[] | undefined =
      options.tools && options.tools.length > 0
        ? options.tools.map((t) => ({
            type: 'function' as const,
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          }))
        : undefined;

    const generationConfig: Record<string, unknown> = {};
    if (typeof options.temperature === 'number') {
      generationConfig.temperature = options.temperature;
    }
    if (typeof options.maxTokens === 'number') {
      generationConfig.max_output_tokens = options.maxTokens;
    }

    const responseFormat: Interactions.TextResponseFormat | undefined =
      options.jsonSchema
        ? {
            type: 'text',
            mime_type: 'application/json',
            schema: options.jsonSchema,
          }
        : undefined;

    const useStream = Boolean(options.onTextDelta || options.onThoughtDelta);

    try {
      if (useStream) {
        const stream = await ai.interactions.create({
          model,
          input: inputSteps,
          system_instruction: options.systemInstruction,
          tools,
          generation_config:
            Object.keys(generationConfig).length > 0
              ? (generationConfig as Interactions.GenerationConfig)
              : undefined,
          response_format: responseFormat,
          stream: true,
        });

        let text = '';
        let thoughtSummary = '';
        const toolCalls: ChatToolCall[] = [];
        let tokensIn = 0;
        let tokensOut = 0;
        let rawInteractionId: string | undefined;

        for await (const event of stream) {
          if (options.signal?.aborted) {
            throw new Error('Request aborted');
          }
          if (event.event_type === 'interaction.created') {
            rawInteractionId = event.interaction?.id;
          } else if (event.event_type === 'step.delta' && event.delta) {
            if (event.delta.type === 'text' && event.delta.text) {
              text += event.delta.text;
              options.onTextDelta?.(event.delta.text);
            } else if (
              event.delta.type === 'thought_summary' &&
              'content' in event.delta
            ) {
              const summaryText =
                typeof (event.delta as { content?: { text?: string } }).content
                  ?.text === 'string'
                  ? (event.delta as { content?: { text?: string } }).content!
                      .text!
                  : '';
              if (summaryText) {
                thoughtSummary += summaryText;
                options.onThoughtDelta?.(summaryText);
              }
            } else if (
              (event.delta.type as string) === 'function_call'
            ) {
              const fc = event.delta as unknown as {
                id?: string;
                name?: string;
                arguments?: Record<string, unknown>;
              };
              if (fc.name) {
                toolCalls.push({
                  id: fc.id || `call_${toolCalls.length + 1}`,
                  name: fc.name,
                  arguments: fc.arguments ?? {},
                });
              }
            }
          } else if (event.event_type === 'step.stop') {
            // Finalized step handled on interaction.completed if needed
          } else if (event.event_type === 'interaction.completed') {
            const interaction = event.interaction;
            rawInteractionId = interaction?.id ?? rawInteractionId;
            tokensIn = Number(interaction?.usage?.total_input_tokens ?? 0);
            tokensOut = Number(interaction?.usage?.total_output_tokens ?? 0);

            if (interaction?.steps) {
              let fallbackText = '';
              for (const step of interaction.steps) {
                if (
                  step.type === 'function_call' &&
                  step.name &&
                  !toolCalls.some((t) => t.id === step.id)
                ) {
                  toolCalls.push({
                    id: step.id || `call_${toolCalls.length + 1}`,
                    name: step.name,
                    arguments:
                      (step.arguments as Record<string, unknown>) ?? {},
                  });
                } else if (step.type === 'model_output' && Array.isArray(step.content)) {
                  for (const part of step.content) {
                    if (part.type === 'text' && part.text) {
                      fallbackText += part.text;
                    }
                  }
                }
              }
              if (!text && fallbackText) {
                text = fallbackText;
                options.onTextDelta?.(text);
              }
            }
          }
        }

        return {
          text,
          thoughtSummary,
          toolCalls,
          tokensIn,
          tokensOut,
          latencyMs: Date.now() - start,
          model,
          rawInteractionId,
        };
      }

      const response = await ai.interactions.create({
        model,
        input: inputSteps,
        system_instruction: options.systemInstruction,
        tools,
        generation_config:
          Object.keys(generationConfig).length > 0
            ? (generationConfig as Interactions.GenerationConfig)
            : undefined,
        response_format: responseFormat,
      });

      const toolCalls: ChatToolCall[] = [];
      let thoughtSummary = '';
      for (const step of response.steps ?? []) {
        if (step.type === 'function_call' && step.name) {
          toolCalls.push({
            id: step.id || `call_${toolCalls.length + 1}`,
            name: step.name,
            arguments: (step.arguments as Record<string, unknown>) ?? {},
          });
        } else if (step.type === 'thought' && Array.isArray(step.summary)) {
          for (const item of step.summary) {
            if (item && typeof item === 'object' && 'text' in item) {
              thoughtSummary += String((item as { text: unknown }).text ?? '');
            }
          }
        }
      }

      return {
        text: response.output_text ?? '',
        thoughtSummary,
        toolCalls,
        tokensIn: Number(response.usage?.total_input_tokens ?? 0),
        tokensOut: Number(response.usage?.total_output_tokens ?? 0),
        latencyMs: Date.now() - start,
        model,
        rawInteractionId: response.id,
      };
    } catch (err) {
      throw new ProviderExecutionError(`Gemini API error: ${formatGeminiError(err)}`);
    }
  }

  async testConnection(provider: ResolvedProvider): Promise<ProviderTestResult> {
    const start = Date.now();
    if (!provider.apiKey) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: 'Gemini API key is empty.',
      };
    }
    try {
      const ai = new GoogleGenAI({ apiKey: provider.apiKey });
      const res = await ai.interactions.create({
        model: provider.defaultModel || 'gemini-4-hydrogen',
        input: 'Reply with the single word: READY',
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected (${res.output_text?.trim() || 'OK'})`,
        availableModels: RECOMMENDED_GEMINI_MODELS,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: formatGeminiError(err),
      };
    }
  }
}
