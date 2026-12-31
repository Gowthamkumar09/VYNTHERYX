import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { bugRepairSummary } from '../engine/sidebar-rehydrate.js';
import { paginate } from '../observability.js';

export function registerBugRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/bugs', async (req) => {
    const query = req.query as {
      workspaceId?: string;
      applicationId?: string;
      limit?: string;
      offset?: string;
    };
    const wsId = query.workspaceId || rt.store.listWorkspaces()[0]?.id;
    const { items, pagination } = paginate(
      wsId ? rt.store.listBugReports(wsId, query.applicationId) : [],
      query,
    );
    return { bugs: items, pagination };
  });

  // Public counts-only summary; titles/evidence/repair stay operator-only.
  app.get('/api/v1/bugs/summary', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    return {
      summary: bugRepairSummary(
        rt.config.rootDir,
        wsId ? rt.store.listBugReports(wsId) : [],
      ),
    };
  });

  app.post('/api/v1/bugs/:id/repair', async (req) => {
    const { id } = req.params as { id: string };
    const bug = await rt.bugEngine.repairBug(id);
    return { bug };
  });
}
