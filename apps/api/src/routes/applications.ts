import { CreateApplicationSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { rehydrateApplicationsFromDisk } from '../engine/application-rehydrate.js';
import { paginate } from '../observability.js';

export function registerApplicationRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/applications', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    // Self-heal after a DB reset / newly committed app on disk.
    if (wsId) rehydrateApplicationsFromDisk(rt.store, rt.config, wsId);
    const { items, pagination } = paginate(
      wsId ? rt.store.listApplications(wsId) : [],
      req.query as Record<string, unknown>,
    );
    return { applications: items, pagination };
  });

  app.post('/api/v1/applications', async (req, reply) => {
    const parsed = CreateApplicationSchema.parse(req.body);
    const created = await rt.factory.generateApplication(parsed);
    return reply.code(201).send({ application: created });
  });

  app.get('/api/v1/applications/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const found = rt.store.getApplication(id);
    if (!found) return reply.code(404).send({ error: 'Application not found' });
    return {
      application: found,
      files: rt.factory.listAppFiles(id),
      logs: rt.runner.getLogs(id),
    };
  });

  app.get('/api/v1/applications/:id/file', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { path: filePath } = req.query as { path?: string };
    if (!filePath) return reply.code(400).send({ error: 'path query required' });
    try {
      const content = rt.factory.readAppFile(id, filePath);
      return { path: filePath, content };
    } catch (err) {
      return reply.code(404).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/v1/applications/:id/start', async (req) => {
    const { id } = req.params as { id: string };
    const updated = await rt.runner.startApp(id);
    return { application: updated, logs: rt.runner.getLogs(id) };
  });

  app.post('/api/v1/applications/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    const updated = await rt.runner.stopApp(id);
    if (!updated) return reply.code(404).send({ error: 'Application not found' });
    return { application: updated };
  });

  app.post('/api/v1/applications/:id/deploy', async (req) => {
    const { id } = req.params as { id: string };
    const result = await rt.runner.triggerDeployWebhook(id);
    return { result, application: rt.store.getApplication(id) };
  });

  app.post('/api/v1/applications/:id/scan', async (req) => {
    const { id } = req.params as { id: string };
    const scan = await rt.bugEngine.scanApplication(id);
    return { scan, application: rt.store.getApplication(id) };
  });

  app.delete('/api/v1/applications/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    await rt.runner.stopApp(id);
    const deleted = rt.store.deleteApplication(id);
    if (!deleted) return reply.code(404).send({ error: 'Application not found' });
    return { deleted: true };
  });
}
