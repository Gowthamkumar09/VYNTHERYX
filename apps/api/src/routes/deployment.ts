import type { DeploymentTargetDTO } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';

export function registerDeploymentRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/deployment/overview', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) {
      return { providers: [], targets: [], usage: rt.gateway.getUsageMetrics() };
    }
    return {
      providers: rt.deployManager.getProviderReadiness(wsId),
      targets: rt.store.listDeploymentTargets(wsId),
      usage: rt.gateway.getUsageMetrics(),
    };
  });

  app.post('/api/v1/deployment/deploy', async (req) => {
    const { workspaceId, applicationId, provider } = (req.body || {}) as {
      workspaceId?: string;
      applicationId: string;
      provider: DeploymentTargetDTO['provider'];
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) throw new Error('Workspace not found');
    if (!applicationId) throw new Error('applicationId is required');
    const target = await rt.deployManager.deployApplication({
      workspaceId: wsId,
      applicationId,
      provider: provider || 'local_isolated',
    });
    return { target };
  });
}
