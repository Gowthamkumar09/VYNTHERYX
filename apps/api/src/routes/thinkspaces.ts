import {
  CreateThinkSpaceEdgeSchema,
  CreateThinkSpaceNodeSchema,
  CreateThinkSpaceSchema,
  RunThinkSpaceLabSchema,
  ThinkSpaceAiActionSchema,
  UpdateThinkSpaceNodeSchema,
} from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { paginate } from '../observability.js';

export function registerThinkSpaceRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/thinkspaces', async (req) => {
    await rt.stateVault.hydrate();
    const query = req.query as {
      workspaceId?: string;
      limit?: string;
      offset?: string;
    };
    const wsId = query.workspaceId || rt.store.listWorkspaces()[0]?.id;
    const allThinkspaces = wsId ? rt.store.listThinkSpaces(wsId) : [];
    const { items: thinkspaces, pagination } = paginate(allThinkspaces, query);
    return {
      thinkspaces,
      pagination,
      persistence: {
        liveCount: allThinkspaces.length,
        persisted: rt.stateVault.status().configured,
        note: 'ThinkSpaces sync to the encrypted GitHub state vault and restore after a host restart when configured.',
        vault: rt.stateVault.status(),
      },
    };
  });

  app.post('/api/v1/thinkspaces', async (req, reply) => {
    const parsed = CreateThinkSpaceSchema.parse(req.body);
    const created = rt.store.createThinkSpace(
      parsed.workspaceId,
      parsed.title,
      parsed.description,
    );
    const vault = await rt.stateVault.syncNow();
    return reply.code(201).send({ thinkspace: created, vault });
  });

  app.get('/api/v1/thinkspaces/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const graph = rt.store.getThinkSpaceGraph(id);
    if (!graph) return reply.code(404).send({ error: 'ThinkSpace not found' });
    return graph;
  });

  app.delete('/api/v1/thinkspaces/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = rt.store.deleteThinkSpace(id);
    if (!deleted) return reply.code(404).send({ error: 'ThinkSpace not found' });
    rt.stateVault.recordTombstone('thinkspaces', id);
    const vault = await rt.stateVault.syncNow();
    return { deleted: true, vault };
  });

  app.post('/api/v1/thinkspaces/:id/nodes', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!rt.store.getThinkSpace(id)) {
      return reply.code(404).send({ error: 'ThinkSpace not found' });
    }
    const parsed = CreateThinkSpaceNodeSchema.parse(req.body);
    const node = rt.store.createThinkSpaceNode(id, parsed);
    const vault = await rt.stateVault.syncNow();
    return reply.code(201).send({ node, vault });
  });

  app.patch('/api/v1/thinkspaces/:id/nodes/:nodeId', async (req, reply) => {
    const { nodeId } = req.params as { id: string; nodeId: string };
    const parsed = UpdateThinkSpaceNodeSchema.parse(req.body);
    const updated = rt.store.updateThinkSpaceNode(nodeId, parsed);
    if (!updated) return reply.code(404).send({ error: 'Node not found' });
    const vault = await rt.stateVault.syncNow();
    return { node: updated, vault };
  });

  app.delete('/api/v1/thinkspaces/:id/nodes/:nodeId', async (req, reply) => {
    const { nodeId } = req.params as { id: string; nodeId: string };
    const deleted = rt.store.deleteThinkSpaceNode(nodeId);
    if (!deleted) return reply.code(404).send({ error: 'Node not found' });
    rt.stateVault.recordTombstone('thinkspace_nodes', nodeId);
    const vault = await rt.stateVault.syncNow();
    return { deleted: true, vault };
  });

  app.post('/api/v1/thinkspaces/:id/edges', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!rt.store.getThinkSpace(id)) {
      return reply.code(404).send({ error: 'ThinkSpace not found' });
    }
    const parsed = CreateThinkSpaceEdgeSchema.parse(req.body);
    const edge = rt.store.createThinkSpaceEdge(id, parsed);
    const vault = await rt.stateVault.syncNow();
    return reply.code(201).send({ edge, vault });
  });

  app.delete('/api/v1/thinkspaces/:id/edges/:edgeId', async (req, reply) => {
    const { edgeId } = req.params as { id: string; edgeId: string };
    const deleted = rt.store.deleteThinkSpaceEdge(edgeId);
    if (!deleted) return reply.code(404).send({ error: 'Edge not found' });
    rt.stateVault.recordTombstone('thinkspace_edges', edgeId);
    const vault = await rt.stateVault.syncNow();
    return { deleted: true, vault };
  });

  app.post('/api/v1/thinkspaces/:id/ai', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = ThinkSpaceAiActionSchema.parse(req.body);
    const result = await rt.thinkspaceAI.runAction({
      thinkspaceId: id,
      ...parsed,
    });
    const vault = await rt.stateVault.syncNow();
    return { ...result, vault };
  });

  app.get('/api/v1/thinkspaces/:id/lab', async (req) => {
    const { id } = req.params as { id: string };
    return { sessions: rt.store.listThinkSpaceLabSessions(id) };
  });

  app.post('/api/v1/thinkspaces/:id/lab', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = RunThinkSpaceLabSchema.parse(req.body);
    const lab = await rt.thinkspaceAI.runInnovationLab({
      thinkspaceId: id,
      ...parsed,
    });
    const vault = await rt.stateVault.syncNow();
    return reply.code(201).send({ lab, vault });
  });
}
