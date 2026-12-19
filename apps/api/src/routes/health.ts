import type { FastifyInstance } from 'fastify';
import type { VyntrixRuntime } from '../app.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  rt: VyntrixRuntime,
): void {
  app.get('/api/v1/health', async () => {
    const providers = rt.gateway.listAllProviders();
    return {
      status: 'ok',
      service: 'vyntrix-api',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      hasConfiguredProvider: rt.gateway.hasConfiguredProvider(),
      providerCount: providers.length,
      toolsCount: rt.tools.listDescriptors().length,
    };
  });

  app.get('/api/v1/tools', async () => {
    return { tools: rt.tools.listDescriptors() };
  });
}
