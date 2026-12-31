import { CognitiveRunRequestSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { paginate } from '../observability.js';

export function registerCognitiveRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/cognitive/sessions', async (req) => {
    await rt.stateVault.hydrate();
    const query = req.query as {
      workspaceId?: string;
      limit?: string;
      offset?: string;
    };
    const wsId = query.workspaceId || rt.store.listWorkspaces()[0]?.id;
    const allSessions = wsId ? rt.store.listCognitiveSessions(wsId) : [];
    const { items: sessions, pagination } = paginate(allSessions, query);
    return {
      sessions,
      pagination,
      persistence: {
        liveCount: allSessions.length,
        persisted: rt.stateVault.status().configured,
        note: 'Cognitive sessions/steps sync to the encrypted GitHub state vault and restore after a host restart when configured.',
        vault: rt.stateVault.status(),
      },
    };
  });

  app.get('/api/v1/cognitive/sessions/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = rt.store.getCognitiveSession(id);
    if (!session) {
      return reply.code(404).send({ error: 'Cognitive session not found' });
    }
    return {
      session,
      steps: rt.store.listCognitiveSteps(id),
    };
  });

  app.delete('/api/v1/cognitive/sessions/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = rt.store.deleteCognitiveSession(id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Cognitive session not found' });
    }
    rt.stateVault.recordTombstone('cognitive_sessions', id);
    const vault = await rt.stateVault.syncNow();
    return { deleted: true, vault };
  });

  app.post('/api/v1/cognitive/run', async (req) => {
    const parsed = CognitiveRunRequestSchema.parse(req.body);
    const result = await rt.cognitive.execute(parsed, () => {});
    const vault = await rt.stateVault.syncNow();
    return { ...result, vault };
  });

  app.post('/api/v1/cognitive/stream', async (req, reply) => {
    const parsed = CognitiveRunRequestSchema.parse(req.body);

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const controller = new AbortController();
    req.raw.on('close', () => controller.abort());

    const writeEvent = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await rt.cognitive.execute(
        parsed,
        (ev) => writeEvent(ev.type, ev),
        controller.signal,
      );
      const vault = await rt.stateVault.syncNow();
      writeEvent('persistence', { type: 'persistence', vault });
    } catch (err) {
      const code = (err as { code?: string }).code;
      writeEvent('error', {
        type: 'error',
        code: code || 'COGNITIVE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    }
  });
}
