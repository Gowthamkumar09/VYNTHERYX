import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { EmbeddingService } from '../src/ai/embeddings.js';
import { ModelGateway } from '../src/ai/gateway.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import { SecretVault } from '../src/security/vault.js';
import { safeEvaluateMath, ToolRegistry } from '../src/tools/registry.js';

// Hermetic config: CI exports real provider keys; embeddings must stay
// on the local fallback instead of calling a live provider.
const emptyProviders: AppConfig['envProviders'] = {
  groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

describe('ToolRuntime & Deterministic Math', () => {
  it('evaluates math expressions safely and rejects injection', () => {
    assert.equal(safeEvaluateMath('2 + 3 * 4'), 14);
    assert.equal(safeEvaluateMath('(2 + 3) * 4'), 20);
    assert.equal(safeEvaluateMath('sqrt(16) + 2^3'), 12);
    assert.throws(() => safeEvaluateMath('10 / 0'));
    assert.throws(() => safeEvaluateMath('process.exit(1)'));
  });

  it('stores and searches semantic memory, transforms JSON, and blocks private SSRF hosts', async () => {
    const db = openDatabase(':memory:');
    const vault = new SecretVault(crypto.randomBytes(32));
    const store = new VyntheryxStore(db, vault);
    const ws = store.bootstrapDefaults();
    const config = loadConfig({ dbPath: ':memory:', envProviders: emptyProviders });
    const gateway = new ModelGateway(store, config);
    const embeddings = new EmbeddingService(gateway);
    const tools = new ToolRegistry(store, embeddings);

    const storeRes = await tools.execute(
      'memory_store',
      {
        title: 'PostgreSQL Connection Pool Sizing',
        content: 'Set max connections to (2 * CPU cores) + effective_spindle_count.',
        kind: 'decision',
        tags: ['postgres', 'database'],
      },
      { workspaceId: ws.id },
    );
    assert.equal(storeRes.ok, true);

    const searchRes = await tools.execute(
      'memory_search',
      { query: 'database connection pool sizing' },
      { workspaceId: ws.id },
    );
    assert.equal(searchRes.ok, true);
    const results = (searchRes.data as { results: Array<{ title: string }> })
      .results;
    assert.equal(results.length, 1);
    assert.equal(results[0].title, 'PostgreSQL Connection Pool Sizing');

    const jsonRes = await tools.execute(
      'json_transform',
      {
        operation: 'stats',
        data: [{ lat: 10 }, { lat: 20 }, { lat: 30 }],
        field: 'lat',
      },
      { workspaceId: ws.id },
    );
    assert.equal(jsonRes.ok, true);
    assert.equal((jsonRes.data as { avg: number }).avg, 20);

    const ssrfRes = await tools.execute(
      'web_fetch',
      { url: 'http://127.0.0.1:4310/api/v1/health' },
      { workspaceId: ws.id },
    );
    assert.equal(ssrfRes.ok, false);
    assert.match(
      String((ssrfRes.data as { error: string }).error),
      /private or loopback/i,
    );

    const metaRes = await tools.execute(
      'web_fetch',
      { url: 'http://169.254.169.254/latest/meta-data/' },
      { workspaceId: ws.id },
    );
    assert.equal(metaRes.ok, false);

    db.close();
  });
});
