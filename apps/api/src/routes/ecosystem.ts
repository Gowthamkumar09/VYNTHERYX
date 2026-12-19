import { CreateGithubIssueSchema } from '@vyntrix/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntrixRuntime } from '../app.js';

export function registerEcosystemRoutes(
  app: FastifyInstance,
  rt: VyntrixRuntime,
): void {
  app.get('/api/v1/ecosystem/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { overview: null, reports: [] };
    const overview = await rt.ecosystem.syncAndGetOverview(wsId);
    const reports = rt.store.listDailyEngineeringReports(wsId);
    const schedule = rt.scheduler.getScheduleOverview(wsId);
    return {
      overview,
      reports,
      schedule,
      hasAiProvider: rt.gateway.hasConfiguredProvider(),
    };
  });

  app.post('/api/v1/ecosystem/sync', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const overview = await rt.ecosystem.syncAndGetOverview(wsId);
    return { overview };
  });

  app.post('/api/v1/ecosystem/issues', async (req, reply) => {
    const parsed = CreateGithubIssueSchema.parse(req.body);
    const res = await rt.ecosystem.createOrReuseIssue(parsed);
    return reply.code(res.created ? 201 : 200).send(res);
  });

  app.post('/api/v1/ecosystem/bots/publish', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.botPublisher.publishAllBots(wsId);
    return result;
  });

  app.post('/api/v1/ecosystem/daily/run', async (req) => {
    const { workspaceId, maxCommits } = (req.body || {}) as {
      workspaceId?: string;
      maxCommits?: number;
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const report = await rt.dailyEngineering.runDailyWorkflow(
      wsId,
      'manual',
      Math.min(10, Math.max(1, Number(maxCommits || 10))),
    );
    return { report };
  });

  app.get('/api/v1/ecosystem/daily/reports', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    return {
      reports: wsId ? rt.store.listDailyEngineeringReports(wsId) : [],
    };
  });
}
