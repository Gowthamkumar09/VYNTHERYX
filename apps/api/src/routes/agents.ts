import { CreateAgentSchema, UpdateAgentSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { persistedStats } from '../engine/persisted-stats.js';
import { paginate } from '../observability.js';
import type { VyntheryxRuntime } from '../app.js';

export function registerAgentRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/agents', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    // DB task counters reset with the ephemeral disk, so cards showed
    // 0 ok / 0 fail forever. Ship the real per-agent sweep counters
    // parsed from committed reports alongside (labelled by source);
    // the UI shows them when DB counters are zero, never merged.
    const persisted = persistedStats(rt.config.rootDir);
    const { items, pagination } = paginate(
      wsId ? rt.store.listAgents(wsId) : [],
      req.query as Record<string, unknown>,
    );
    return {
      agents: items,
      pagination,
      agentSweep: persisted.agentSweep,
      sweepRuns: persisted.sweepRuns,
      sweepSource: persisted.sweepSource,
    };
  });

  app.post('/api/v1/agents', async (req, reply) => {
    const parsed = CreateAgentSchema.parse(req.body);
    const agent = rt.store.createAgent(parsed, false);
    return reply.code(201).send({ agent });
  });

  app.patch('/api/v1/agents/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateAgentSchema.parse(req.body);
    const updated = rt.store.updateAgent(id, parsed);
    if (!updated) return reply.code(404).send({ error: 'Agent not found' });
    return { agent: updated };
  });

  app.delete('/api/v1/agents/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = rt.store.deleteAgent(id);
    if (!deleted) return reply.code(404).send({ error: 'Agent not found' });
    return { deleted: true };
  });

  app.get('/api/v1/agents/registry', async (req) => {
    const { items, pagination } = paginate(
      rt.agentRegistry.discoverModularAgents(),
      req.query as Record<string, unknown>,
    );
    return { agents: items, pagination };
  });

  app.post('/api/v1/agents/registry/verify', async () => {
    const verification = await rt.agentRegistry.verifyAllModularAgents();
    return { verification };
  });

  app.post('/api/v1/agents/registry/:slug/run', async (req) => {
    const { slug } = req.params as { slug: string };
    const input = (req.body || {}) as Record<string, unknown>;
    const outcome = await rt.agentRegistry.executeModularAgent(slug, input);
    return { outcome };
  });
}
