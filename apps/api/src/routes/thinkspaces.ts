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
import { operatorResetState } from '../engine/sidebar-rehydrate.js';

export function registerThinkSpaceRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/thinkspaces', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    const thinkspaces = wsId ? rt.store.listThinkSpaces(wsId) : [];
    return {
      thinkspaces,
      persistence: operatorResetState('thinkspaces', thinkspaces.length),
    };
  });

  app.post('/api/v1/thinkspaces', async (req, reply) => {
    const parsed = CreateThinkSpaceSchema.parse(req.body);
    const created = rt.store.createThinkSpace(
      parsed.workspaceId,
      parsed.title,
      parsed.description,
    );
    return reply.code(201).send({ thinkspace: created });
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
    return { deleted: true };
  });

  app.post('/api/v1/thinkspaces/:id/nodes', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!rt.store.getThinkSpace(id)) {
      return reply.code(404).send({ error: 'ThinkSpace not found' });
    }
    const parsed = CreateThinkSpaceNodeSchema.parse(req.body);
    const node = rt.store.createThinkSpaceNode(id, parsed);
    return reply.code(201).send({ node });
  });

  app.patch('/api/v1/thinkspaces/:id/nodes/:nodeId', async (req, reply) => {
    const { nodeId } = req.params as { id: string; nodeId: string };
    const parsed = UpdateThinkSpaceNodeSchema.parse(req.body);
    const updated = rt.store.updateThinkSpaceNode(nodeId, parsed);
    if (!updated) return reply.code(404).send({ error: 'Node not found' });
    return { node: updated };
  });

  app.delete('/api/v1/thinkspaces/:id/nodes/:nodeId', async (req, reply) => {
    const { nodeId } = req.params as { id: string; nodeId: string };
    const deleted = rt.store.deleteThinkSpaceNode(nodeId);
    if (!deleted) return reply.code(404).send({ error: 'Node not found' });
    return { deleted: true };
  });

  app.post('/api/v1/thinkspaces/:id/edges', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!rt.store.getThinkSpace(id)) {
      return reply.code(404).send({ error: 'ThinkSpace not found' });
    }
    const parsed = CreateThinkSpaceEdgeSchema.parse(req.body);
    const edge = rt.store.createThinkSpaceEdge(id, parsed);
    return reply.code(201).send({ edge });
  });

  app.delete('/api/v1/thinkspaces/:id/edges/:edgeId', async (req, reply) => {
    const { edgeId } = req.params as { id: string; edgeId: string };
    const deleted = rt.store.deleteThinkSpaceEdge(edgeId);
    if (!deleted) return reply.code(404).send({ error: 'Edge not found' });
    return { deleted: true };
  });

  app.post('/api/v1/thinkspaces/:id/ai', async (req) => {
    const { id } = req.params as { id: string };
    const parsed = ThinkSpaceAiActionSchema.parse(req.body);
    const result = await rt.thinkspaceAI.runAction({
      thinkspaceId: id,
      ...parsed,
    });
    return result;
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
    return reply.code(201).send({ lab });
  });
}
