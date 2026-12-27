import {
  CreateWorkspaceSchema,
  UpdateWorkspaceSettingsSchema,
} from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { persistedStats } from '../engine/persisted-stats.js';
import type { VyntheryxRuntime } from '../app.js';

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/workspaces', async () => {
    return { workspaces: rt.store.listWorkspaces() };
  });

  app.post('/api/v1/workspaces', async (req, reply) => {
    const parsed = CreateWorkspaceSchema.parse(req.body);
    const ws = rt.store.createWorkspace(parsed);
    return reply.code(201).send({ workspace: ws });
  });

  app.get('/api/v1/workspaces/:id/metrics', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ws = rt.store.getWorkspace(id);
    if (!ws) return reply.code(404).send({ error: 'Workspace not found' });
    return {
      workspace: ws,
      metrics: rt.store.getWorkspaceMetrics(id),
      persisted: persistedStats(rt.config.rootDir),
      events: rt.store.listExecutionEvents(id, 40),
      reports: rt.store.listEngineeringReports(id).slice(0, 10),
      schedule: rt.scheduler.getScheduleOverview(id),
    };
  });

  app.get('/api/v1/workspaces/:id/settings', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ws = rt.store.getWorkspace(id);
    if (!ws) return reply.code(404).send({ error: 'Workspace not found' });
    return { settings: rt.store.getWorkspaceSettings(id) };
  });

  app.patch('/api/v1/workspaces/:id/settings', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ws = rt.store.getWorkspace(id);
    if (!ws) return reply.code(404).send({ error: 'Workspace not found' });
    const parsed = UpdateWorkspaceSettingsSchema.parse(req.body);
    const settings = rt.store.updateWorkspaceSettings(id, parsed);
    return { settings };
  });
}
