import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';

export function registerSchedulerRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/scheduler/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { overview: null, reports: [] };
    return {
      overview: rt.scheduler.getScheduleOverview(wsId),
      reports: rt.store.listEngineeringReports(wsId),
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
