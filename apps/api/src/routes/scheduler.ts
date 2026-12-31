import type { FastifyInstance } from 'fastify';
import { persistedReports } from '../engine/repo-history.js';
import { repoSchedulerHistory } from '../engine/sidebar-rehydrate.js';
import type { VyntheryxRuntime } from '../app.js';

export function registerSchedulerRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/scheduler/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { overview: null, reports: [] };
    // Execution History reads reports from here. Live DB reports reset
    // with the free host disk, so merge in the committed daily reports
    // rehydrated from reports/daily/*.md (labelled persisted).
    const liveReports = rt.store.listEngineeringReports(wsId);
    const repoReports = persistedReports(rt.config.rootDir, wsId);
    return {
      overview: rt.scheduler.getScheduleOverview(wsId),
      reports: [...liveReports, ...repoReports].slice(0, 40),
      history: {
        liveReports: liveReports.length,
        persistedReports: repoReports.length,
        repo: repoSchedulerHistory(rt.config.rootDir),
        note:
          'Persisted reports are rehydrated from committed reports/daily/*.md ' +
          'and survive host restarts.',
      },
    };
  });

  app.post('/api/v1/scheduler/trigger', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const run = await rt.scheduler.executeDailyMission(wsId, 'manual');
    return { run };
  });

  app.post('/api/v1/scheduler/jobs/:id/retry', async (req, reply) => {
    const { id } = req.params as { id: string };
    const retried = rt.store.retryJob(id);
    if (!retried) return reply.code(404).send({ error: 'Job not found' });
    void rt.scheduler.processNextQueuedJob();
    return { job: retried };
  });
}
