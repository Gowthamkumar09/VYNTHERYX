import { CreateMemorySchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { computeLocalVector, cosineSimilarity } from '../ai/embeddings.js';
import { repoMemoryNodes } from '../engine/repo-history.js';
import type { VyntheryxRuntime } from '../app.js';
import { paginate } from '../observability.js';

export function registerMemoryRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/memory', async (req) => {
    await rt.stateVault.hydrate();
    const reqQuery = req.query as {
      workspaceId?: string;
      q?: string;
      limit?: string;
      offset?: string;
    };
    const { workspaceId, q } = reqQuery;
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) {
      return {
        items: [],
        pagination: paginate([], reqQuery).pagination,
        liveCount: 0,
        persistedCount: 0,
      };
    }

    // Memory Vault must not go empty on host restart: operator DB
    // memories reset with the free disk, so merge in read-only nodes
    // rehydrated from committed repo knowledge (failure lessons,
    // daily reports, docs), each labelled with its source path.
    const liveRaw = rt.store
      .listMemoryNodes(wsId)
      .map((rec) => ({ ...rec, persisted: false }));
    const live = liveRaw.map(({ embedding: _emb, ...rest }) => rest);
    const persisted = repoMemoryNodes(rt.config.rootDir, wsId);
    const records = [...live, ...persisted];
    const counts = {
      liveCount: live.length,
      persistedCount: persisted.length,
      note:
        'Repo nodes are rehydrated from committed files (read-only). Operator ' +
        'memories sync to the encrypted GitHub state vault and are restored ' +
        'after a host restart when the vault is configured.',
      vault: rt.stateVault.status(),
    };
    if (!q || !q.trim()) {
      const { items, pagination } = paginate(records, reqQuery);
      return { items, pagination, ...counts };
    }

    const query = q.trim();
    const qEmb = (await rt.embeddings.embed(query)).vector;
    const qLocal = computeLocalVector(query);
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = [...liveRaw, ...persisted]
      .map((rec) => {
        const blob = `${rec.title} ${rec.content} ${rec.tags.join(' ')}`;
        const embedding =
          'embedding' in rec && Array.isArray(rec.embedding)
            ? rec.embedding
            : undefined;
        const sim =
          embedding && embedding.length === qEmb.length
            ? cosineSimilarity(qEmb, embedding)
            : cosineSimilarity(qLocal, computeLocalVector(blob));
        const lower = blob.toLowerCase();
        const hits = terms.reduce(
          (acc, term) => (lower.includes(term) ? acc + 1 : acc),
          0,
        );
        const keywordScore = terms.length > 0 ? (hits / terms.length) * 0.35 : 0;
        const { embedding: _emb, ...dto } = rec as typeof rec & {
          embedding?: number[] | null;
        };
        return {
          ...dto,
          similarity: Number((sim * 0.65 + keywordScore).toFixed(4)),
        };
      })
      .filter((r) => (r.similarity ?? 0) >= 0.08)
      .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));

    const { items, pagination } = paginate(scored, reqQuery);
    return { items, pagination, ...counts };
  });

  app.post('/api/v1/memory', async (req, reply) => {
    const parsed = CreateMemorySchema.parse(req.body);
    const emb = await rt.embeddings.embed(`${parsed.title}\n${parsed.content}`);
    const created = rt.store.createMemoryNode({
      ...parsed,
      embedding: emb.vector,
      embeddingModel: emb.model,
    });
    const { embedding: _emb, ...dto } = created;
    const vault = await rt.stateVault.syncNow();
    return reply.code(201).send({ item: { ...dto, persisted: vault.configured && !vault.lastError }, vault });
  });

  app.delete('/api/v1/memory/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (id.startsWith('repo-')) {
      return reply.code(409).send({
        error:
          'Persisted repo memory is read-only; it is rehydrated from committed ' +
          'repo files and cannot be deleted from the vault.',
      });
    }
    const deleted = rt.store.deleteMemoryNode(id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Memory node not found' });
    }
    rt.stateVault.recordTombstone('memory_nodes', id);
    const vault = await rt.stateVault.syncNow();
    return { deleted: true, vault };
  });
}
