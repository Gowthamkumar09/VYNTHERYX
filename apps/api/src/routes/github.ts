import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';

export function registerGithubRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/github/status', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { status: null };
    return { status: await rt.github.getStatus(wsId) };
  });

  app.post('/api/v1/github/init', async () => {
    return await rt.github.initializeLocalGit();
  });

  app.post('/api/v1/github/applications/:appId/commit', async (req) => {
    const { appId } = req.params as { appId: string };
    const { workspaceId, pushRemote } = (req.body || {}) as {
      workspaceId?: string;
      pushRemote?: boolean;
    };
    const found = rt.store.getApplication(appId);
    const wsId =
      workspaceId || found?.workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    const result = await rt.github.commitVerifiedApplication(
      wsId,
      appId,
      Boolean(pushRemote),
    );
    return { result };
  });
}
