import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { repoGlobalHistory } from '../engine/sidebar-rehydrate.js';

export function registerGlobalRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/global/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) {
      return { sources: [], problems: [], stats: null };
    }
    rt.store.ensureResearchSources(wsId);
    const sources = rt.store.listResearchSources(wsId);
    const problems = rt.store.listDiscoveredProblems(wsId);
    return {
      sources,
      problems,
      stats: {
        sourcesMonitored: sources.length,
        sourcesScannedOk: sources.filter((s) => s.scanStatus === 'ok').length,
        sourcesFailed: sources.filter((s) => s.scanStatus === 'failed' || s.scanStatus === 'rate_limited').length,
        totalDiscovered: problems.length,
        verifiedProblems: problems.filter((p) => p.classification === 'confirmed_problem' || p.classification === 'reported_problem').length,
        emergingOpportunities: problems.filter((p) => p.classification === 'emerging_opportunity').length,
        duplicatesBlocked: problems.filter((p) => p.classification === 'duplicate_discovery').length,
        rejectedOpportunities: problems.filter((p) => p.status === 'rejected').length,
        solutionsBuilt: problems.filter((p) => p.status === 'built' || p.status === 'published').length,
      },
      persistence: repoGlobalHistory(
        rt.config.rootDir,
        rt.store.listApplications(wsId).length,
      ),
    };
  });

  app.post('/api/v1/global/discover', async (req) => {
    const { workspaceId, forceScan, executeTop } = (req.body || {}) as {
      workspaceId?: string;
      forceScan?: boolean;
      executeTop?: boolean;
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.globalIntel.discoverAndEvaluate(wsId, {
      forceScan: forceScan ?? true,
      executeTop: executeTop ?? false,
    });
    return { result };
  });

  app.post('/api/v1/global/execute-top', async (req) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const outcome = await rt.globalIntel.executeTopOpportunity(wsId);
    return { outcome };
  });
}
