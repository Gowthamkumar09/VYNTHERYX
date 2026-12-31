import { CreateGithubIssueSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { persistedStats } from '../engine/persisted-stats.js';
import type { VyntheryxRuntime } from '../app.js';
import { paginate } from '../observability.js';

export function registerEcosystemRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/ecosystem/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) {
      const persisted = persistedStats(rt.config.rootDir);
      return {
        overview: null,
        reports: [],
        persisted,
        persistedReports: persisted.dailyReports,
      };
    }
    const overview = await rt.ecosystem.syncAndGetOverview(wsId);
    const reports = rt.store.listDailyEngineeringReports(wsId);
    const schedule = rt.scheduler.getScheduleOverview(wsId);
    const persisted = persistedStats(rt.config.rootDir);
    return {
      workspaceId: wsId,
      workspaceRecovered: Boolean(workspaceId && workspaceId !== wsId),
      overview,
      reports,
      schedule,
      hasAiProvider: rt.gateway.hasConfiguredProvider(),
      persisted,
      persistedReports: persisted.dailyReports,
      persistedReportsNote:
        reports.length === 0
          ? 'No live DB reports (free-host disk resets). Persisted daily reports are committed under reports/daily/ in the repo.'
          : null,
    };
  });

  app.post('/api/v1/ecosystem/sync', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const overview = await rt.ecosystem.syncAndGetOverview(wsId);
    return { overview };
  });

  app.post('/api/v1/ecosystem/issues', async (req, reply) => {
    const parsed = CreateGithubIssueSchema.parse(req.body);
    const wsId = rt.store.resolveWorkspaceId(parsed.workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const res = await rt.ecosystem.createOrReuseIssue({ ...parsed, workspaceId: wsId });
    return reply.code(res.created ? 201 : 200).send(res);
  });

  app.post('/api/v1/ecosystem/bots/publish', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.botPublisher.publishAllBots(wsId);
    return result;
  });

  app.post('/api/v1/ecosystem/daily/run', async (req) => {
    const { workspaceId, maxCommits } = (req.body || {}) as {
      workspaceId?: string;
      maxCommits?: number;
    };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const report = await rt.dailyEngineering.runDailyWorkflow(
      wsId,
      'manual',
      Math.min(10, Math.max(1, Number(maxCommits || 10))),
    );
    return { report };
  });

  app.get('/api/v1/ecosystem/daily/reports', async (req) => {
    const query = req.query as {
      workspaceId?: string;
      limit?: string;
      offset?: string;
    };
    const wsId = rt.store.resolveWorkspaceId(query.workspaceId);
    const persisted = persistedStats(rt.config.rootDir);
    const { items, pagination } = paginate(
      wsId ? rt.store.listDailyEngineeringReports(wsId) : [],
      query,
    );
    return {
      reports: items,
      pagination,
      // DB report rows reset on restart; committed reports/daily/*.md
      // are the durable fallback (labelled, never passed off as live).
      persistedReports: persisted.dailyReports,
      persisted,
    };
  });

  app.post('/api/v1/ecosystem/topics', async (req) => {
    const { workspaceId, description, topics } = (req.body || {}) as {
      workspaceId?: string;
      description?: string;
      topics?: string[];
    };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.ecosystem.updateRepoMetadataAndTopics({
      workspaceId: wsId,
      description:
        description ||
        'VYNTHERYX — Autonomous AI Software Engineering Organisation: Global Problem Intelligence, Multi-Language Factory (C/C++/Python/Java/Node.js), 25 Specialist Agents & Self-Improving GitHub Ecosystem.',
      topics: topics || [
        'autonomous-ai',
        'ai-agents',
        'multi-agent-system',
        'software-engineering',
        'artificial-intelligence',
        'developer-tools',
        'automation',
        'open-source',
        'ai-engineering',
        'agent-orchestration',
      ],
    });
    return { result };
  });

  app.post('/api/v1/ecosystem/consolidate', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = rt.store.resolveWorkspaceId(workspaceId);
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.ecosystem.consolidateAndArchiveLegacyBotRepos(wsId, [
      { repoName: 'VYNTHERYX-Research-Agent', agentSlug: 'research-agent', role: 'Research Agent' },
      { repoName: 'VYNTHERYX-Software-Architect', agentSlug: 'software-architect', role: 'Software Architect Agent' },
      { repoName: 'VYNTHERYX-Frontend-Agent', agentSlug: 'frontend-agent', role: 'Frontend Developer Agent' },
      { repoName: 'VYNTHERYX-Backend-Agent', agentSlug: 'backend-agent', role: 'Backend Developer Agent' },
      { repoName: 'VYNTHERYX-Database-Agent', agentSlug: 'database-engineer', role: 'Database Engineer Agent' },
      { repoName: 'VYNTHERYX-Testing-Agent', agentSlug: 'testing-agent', role: 'Testing Engineer Agent' },
      { repoName: 'VYNTHERYX-Debugging-Agent', agentSlug: 'debugging-agent', role: 'Debugging Engineer Agent' },
      { repoName: 'VYNTHERYX-Documentation-Agent', agentSlug: 'documentation-agent', role: 'Documentation Agent' },
    ]);
    return { result };
  });
}
