import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';

describe('VYNTHERYX REST API Integration', () => {
  it('serves health, workspaces, providers, memory, thinkspaces, and returns 428 when unconfigured', async () => {
    const { app, runtime } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        envProviders: {
          groqApiKey: '',
          groqBaseUrl: 'https://api.groq.com/openai/v1',
          groqModel: 'openai/gpt-oss-120b',
          geminiApiKey: '',
          openaiApiKey: '',
          openaiBaseUrl: 'https://api.openai.com/v1',
          anthropicApiKey: '',
          ollamaBaseUrl: 'http://127.0.0.1:11434',
        },
      },
      masterKeyBuffer: crypto.randomBytes(32),
    });

    const healthRes = await app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.hasConfiguredProvider, false);

    const wsRes = await app.inject({ method: 'GET', url: '/api/v1/workspaces' });
    assert.equal(wsRes.statusCode, 200);
    const wsId = wsRes.json().workspaces[0].id as string;

    // Running Cognitive Engine without provider must fail transparently with 428 (never fake!)
    const cogFailRes = await app.inject({
      method: 'POST',
      url: '/api/v1/cognitive/run',
      payload: {
        workspaceId: wsId,
        prompt: 'Analyze system resilience',
      },
    });
    assert.equal(cogFailRes.statusCode, 428);
    assert.equal(cogFailRes.json().code, 'UNCONFIGURED_PROVIDER');

    // Create and query Memory node
    const memCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: {
        workspaceId: wsId,
        kind: 'decision',
        title: 'API Gateway Auth',
        content: 'Use AES-256-GCM encrypted vault for stored provider credentials.',
        tags: ['security'],
      },
    });
    assert.equal(memCreate.statusCode, 201);

    const memSearch = await app.inject({
      method: 'GET',
      url: `/api/v1/memory?workspaceId=${wsId}&q=encrypted%20credentials`,
    });
    assert.equal(memSearch.statusCode, 200);
    // Live operator memory merges with read-only repo-persisted nodes
    // (failure lessons/reports/docs) so the vault survives host restarts.
    const memItems = memSearch.json().items as Array<{
      title: string;
      persisted?: boolean;
      source: string;
    }>;
    assert.ok(memItems.some((i) => i.title === 'API Gateway Auth' && !i.persisted));
    assert.ok(memSearch.json().persistedCount > 0);
    assert.ok(
      memItems.some((i) => i.persisted && i.source.startsWith('repo:')),
    );

    // Create ThinkSpace node & edge
    const tsList = await app.inject({
      method: 'GET',
      url: `/api/v1/thinkspaces?workspaceId=${wsId}`,
    });
    const tsId = tsList.json().thinkspaces[0].id as string;
    const nodeCreate = await app.inject({
      method: 'POST',
      url: `/api/v1/thinkspaces/${tsId}/nodes`,
      payload: {
        type: 'evidence',
        title: 'Benchmark Evidence',
        content: 'P99 latency under 18ms.',
        x: 300,
        y: 250,
      },
    });
    assert.equal(nodeCreate.statusCode, 201);

    // Provider CRUD
    const prvCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/providers',
      payload: {
        name: 'Gemini Prod',
        type: 'gemini',
        apiKey: 'AIzaTestKeyForApiTest1234',
        defaultModel: 'gemini-4-hydrogen',
        isDefault: true,
      },
    });
    assert.equal(prvCreate.statusCode, 201);
    const prvId = prvCreate.json().provider.id as string;
    assert.equal(prvCreate.json().provider.maskedKey, 'AIza••••1234');

    const prvDel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/providers/${prvId}`,
    });
    assert.equal(prvDel.statusCode, 200);

    await app.close();
    void runtime;
  });
});
