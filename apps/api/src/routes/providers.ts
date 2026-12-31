import { CreateProviderSchema, UpdateProviderSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { RECOMMENDED_GEMINI_MODELS } from '../ai/adapters/gemini.js';
import { paginate } from '../observability.js';

export function registerProviderRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/providers', async (req) => {
    const { items, pagination } = paginate(
      rt.gateway.listAllProviders(),
      req.query as Record<string, unknown>,
    );
    return {
      providers: items,
      pagination,
      recommendedModels: {
        gemini: RECOMMENDED_GEMINI_MODELS,
        openai: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
        anthropic: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest'],
        ollama: ['llama3.2', 'qwen2.5:14b', 'deepseek-r1:14b'],
      },
    };
  });

  app.post('/api/v1/providers', async (req, reply) => {
    const parsed = CreateProviderSchema.parse(req.body);
    const created = rt.store.createProvider(parsed);
    return reply.code(201).send({ provider: created });
  });

  app.patch('/api/v1/providers/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateProviderSchema.parse(req.body);
    const updated = rt.store.updateProvider(id, parsed);
    if (!updated) {
      return reply.code(404).send({ error: 'Provider not found' });
    }
    return { provider: updated };
  });

  app.post('/api/v1/providers/:id/test', async (req) => {
    const { id } = req.params as { id: string };
    const result = await rt.gateway.testProviderById(id);
    return { result };
  });

  app.get('/api/v1/providers/usage', async () => {
    return {
      usage: rt.gateway.getUsageMetrics(),
    };
  });

  app.delete('/api/v1/providers/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = rt.store.deleteProvider(id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Provider not found' });
    }
    return { deleted: true };
  });
}
