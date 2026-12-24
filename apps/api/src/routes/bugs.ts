import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';

export function registerBugRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/bugs', async (req) => {
    const { workspaceId, applicationId } = req.query as {
      workspaceId?: string;
      applicationId?: string;
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    return {
      bugs: wsId ? rt.store.listBugReports(wsId, applicationId) : [],
    };
  });

  app.post('/api/v1/bugs/:id/repair', async (req) => {
    const { id } = req.params as { id: string };
    const bug = await rt.bugEngine.repairBug(id);
    return { bug };
  });
}
