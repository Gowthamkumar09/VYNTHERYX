import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';

const startedAtMs = Date.now();

export function registerHealthRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  // Public probe for Render/Docker/Oracle health checks. Deliberately
  // contains no secrets, tokens, paths or provider details.
  app.get('/api/v1/health', async () => {
    return {
      status: 'ok',
      service: 'vyntheryx-api',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      environment: rt.config.nodeEnv,
      schedulerEnabled: rt.config.scheduler.enabled,
      hasConfiguredProvider: rt.gateway.hasConfiguredProvider(),
      providerCount: rt.gateway.listAllProviders().length,
      toolsCount: rt.tools.listDescriptors().length,
    };
  });

  app.get('/api/v1/tools', async () => {
    return { tools: rt.tools.listDescriptors() };
  });
}
