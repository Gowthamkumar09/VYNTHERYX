import {
  CreateWorkspaceSchema,
  UpdateWorkspaceSettingsSchema,
} from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { rehydrateApplicationsFromDisk } from '../engine/application-rehydrate.js';
import { persistedStats } from '../engine/persisted-stats.js';
import {
  persistedReportEvents,
  persistedReports,
} from '../engine/repo-history.js';
import { paginate } from '../observability.js';
import type { VyntheryxRuntime } from '../app.js';

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/workspaces', async (req) => {
    const { items, pagination } = paginate(
      rt.store.listWorkspaces(),
      req.query as Record<string, unknown>,
    );
    return { workspaces: items, pagination };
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
    rehydrateApplicationsFromDisk(rt.store, rt.config, id);
    // Render free disk resets SQLite on restart: live reports/events
    // vanish while committed daily reports survive in the repo.
    // Rehydrate History from reports/daily/*.md (labelled persisted)
    // and merge under any live DB rows instead of showing empty.
    const liveReports = rt.store.listEngineeringReports(id);
    const repoReports = persistedReports(rt.config.rootDir, id);
    const liveEvents = rt.store.listExecutionEvents(id, 40);
    const repoEvents = persistedReportEvents(rt.config.rootDir, id);
    return {
      workspace: ws,
      metrics: rt.store.getWorkspaceMetrics(id),
      persisted: persistedStats(rt.config.rootDir),
      events: [...liveEvents, ...repoEvents].slice(0, 60),
      reports: [...liveReports.slice(0, 10), ...repoReports].slice(0, 40),
      history: {
        liveReports: liveReports.length,
        persistedReports: repoReports.length,
        liveEvents: liveEvents.length,
        persistedEvents: repoEvents.length,
        note:
          'Persisted reports/events are rehydrated from committed reports/daily/*.md ' +
          'and survive host restarts. Live DB rows reset when the free host restarts.',
      },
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
