import { CreateOrchestrationSchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { paginate } from '../observability.js';

export function registerOrchestrationRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/orchestrations', async (req) => {
    const query = req.query as {
      workspaceId?: string;
      limit?: string;
      offset?: string;
    };
    const wsId = query.workspaceId || rt.store.listWorkspaces()[0]?.id;
    const { items, pagination } = paginate(
      wsId ? rt.store.listOrchestrationRuns(wsId) : [],
      query,
    );
    return { runs: items, pagination };
  });

  app.get('/api/v1/orchestrations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = rt.store.getOrchestrationRun(id);
    if (!run) {
      return reply.code(404).send({ error: 'Orchestration run not found' });
    }
    return { run };
  });

  app.post('/api/v1/orchestrations', async (req, reply) => {
    const parsed = CreateOrchestrationSchema.parse(req.body);
    const run = await rt.orchestrator.startRun(parsed);
    return reply.code(202).send({ run });
  });

  app.post('/api/v1/orchestrations/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    const cancelled = rt.orchestrator.cancelRun(id);
    if (!cancelled) {
      return reply
        .code(404)
        .send({ error: 'Active orchestration run not found' });
    }
    return { cancelled: true, run: rt.store.getOrchestrationRun(id) };
  });

  app.get('/api/v1/orchestrations/:id/stream', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = rt.store.getOrchestrationRun(id);
    if (!existing) {
      return reply.code(404).send({ error: 'Orchestration run not found' });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('snapshot', { run: existing });

    if (
      existing.status === 'completed' ||
      existing.status === 'failed' ||
      existing.status === 'cancelled'
    ) {
      reply.raw.end();
      return;
    }

    const unsubscribe = rt.orchestrator.subscribe(id, (ev) => {
      writeEvent(ev.type, ev);
      if (
        ev.type === 'run.completed' ||
        ev.type === 'run.failed' ||
        ev.type === 'run.cancelled'
      ) {
        unsubscribe();
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    });

    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) {
        reply.raw.write(': keepalive\n\n');
      }
    }, 15000);

    req.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
