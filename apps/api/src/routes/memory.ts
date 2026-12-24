import { CreateMemorySchema } from '@vyntheryx/shared';
import type { FastifyInstance } from 'fastify';
import { computeLocalVector, cosineSimilarity } from '../ai/embeddings.js';
import type { VyntheryxRuntime } from '../app.js';

export function registerMemoryRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/memory', async (req) => {
    const { workspaceId, q } = req.query as {
      workspaceId?: string;
      q?: string;
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { items: [] };

    const records = rt.store.listMemoryNodes(wsId);
    if (!q || !q.trim()) {
      return {
        items: records.map(({ embedding: _emb, ...rest }) => rest),
      };
    }

    const query = q.trim();
    const qEmb = (await rt.embeddings.embed(query)).vector;
    const qLocal = computeLocalVector(query);
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = records
      .map((rec) => {
        const blob = `${rec.title} ${rec.content} ${rec.tags.join(' ')}`;
        const sim =
          rec.embedding && rec.embedding.length === qEmb.length
            ? cosineSimilarity(qEmb, rec.embedding)
            : cosineSimilarity(qLocal, computeLocalVector(blob));
        const lower = blob.toLowerCase();
        const hits = terms.reduce(
          (acc, term) => (lower.includes(term) ? acc + 1 : acc),
          0,
        );
        const keywordScore = terms.length > 0 ? (hits / terms.length) * 0.35 : 0;
        const { embedding: _emb, ...dto } = rec;
        return {
          ...dto,
          similarity: Number((sim * 0.65 + keywordScore).toFixed(4)),
        };
      })
      .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));

    return { items: scored };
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
    return reply.code(201).send({ item: dto });
  });

  app.delete('/api/v1/memory/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = rt.store.deleteMemoryNode(id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Memory node not found' });
    }
    return { deleted: true };
  });
}
