import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import {
  decryptSnapshot,
  encryptSnapshot,
  mergeSnapshots,
  OperatorStateVault,
  STATE_VAULT_ISSUE_TITLE,
  type OperatorStateSnapshot,
} from '../src/engine/operator-state-vault.js';
import { clearTracesForTest, listTraces, recordTrace } from '../src/engine/next-level.js';
import { SecretVault } from '../src/security/vault.js';

const emptyProviders = {
  groqApiKey: '',
  groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b',
  geminiApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

function makeStore(): VyntheryxStore {
  const store = new VyntheryxStore(
    openDatabase(':memory:'),
    new SecretVault(crypto.randomBytes(32)),
  );
  store.bootstrapDefaults();
  return store;
}

/** In-memory GitHub Issues API: search, create issue, list/post comments. */
function fakeGithub() {
  const comments: Array<{ body: string }> = [];
  let issueCreated = false;
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    if (u.includes('/search/issues')) {
      return json({
        items: issueCreated
          ? [{ number: 99, title: STATE_VAULT_ISSUE_TITLE, html_url: 'https://github.com/o/r/issues/99' }]
          : [],
      });
    }
    if (u.endsWith('/issues') && init.method === 'POST') {
      issueCreated = true;
      return json({ number: 99, html_url: 'https://github.com/o/r/issues/99' }, 201);
    }
    if (u.includes('/issues/99/comments')) {
      if (init.method === 'POST') {
        const body = JSON.parse(String(init.body)).body as string;
        comments.push({ body });
        return json({ id: comments.length, body }, 201);
      }
      return json(comments);
    }
    return json({ message: 'not found' }, 404);
  }) as typeof fetch;
  return { fetchFn, comments };
}

function vaultFor(store: VyntheryxStore, fetchFn: typeof fetch) {
  return new OperatorStateVault({
    store,
    githubToken: 'gh-test-token',
    apiToken: 'operator-secret-token',
    repoFullName: () => 'Gowthamkumar09/VYNTHERYX',
    secrets: ['sk-live-should-never-appear'],
    fetchFn,
  });
}

describe('encrypted operator-state vault', () => {
  it('ciphertext contains no plaintext or secrets; wrong token cannot decrypt', () => {
    const snapshot: OperatorStateSnapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: {
        memory_nodes: [
          { id: 'mem_1', title: 'private-title-xyz', content: 'private-body-xyz' },
        ],
      },
      tombstones: [],
      traces: [],
    };
    const encrypted = encryptSnapshot(snapshot, 'operator-secret-token');
    assert.ok(!encrypted.ciphertext.includes('private-title-xyz'));
    assert.equal(
      decryptSnapshot(encrypted, 'operator-secret-token').tables.memory_nodes?.[0].title,
      'private-title-xyz',
    );
    assert.throws(() => decryptSnapshot(encrypted, 'wrong-token'));
  });

  it('merge keeps newer rows and honours tombstones', () => {
    const base: OperatorStateSnapshot = {
      version: 1,
      exportedAt: '2026-12-31T00:00:00.000Z',
      tables: {
        memory_nodes: [
          { id: 'mem_1', title: 'old', updated_at: '2026-12-31T00:00:00.000Z' },
          { id: 'mem_2', title: 'gone', updated_at: '2026-12-31T00:00:00.000Z' },
        ],
      },
      tombstones: [],
      traces: [],
    };
    const newer: OperatorStateSnapshot = {
      ...base,
      tables: {
        memory_nodes: [
          { id: 'mem_1', title: 'new', updated_at: '2026-12-31T01:00:00.000Z' },
        ],
      },
      tombstones: [
        { table: 'memory_nodes', id: 'mem_2', deletedAt: '2026-12-31T02:00:00.000Z' },
      ],
    };
    const merged = mergeSnapshots(base, newer);
    assert.deepEqual(
      merged.tables.memory_nodes?.map((r) => r.title),
      ['new'],
    );
  });

  it('operator state survives a simulated host restart (fresh DB, new ids)', async () => {
    clearTracesForTest();
    const github = fakeGithub();
    const storeA = makeStore();
    const wsA = storeA.listWorkspaces()[0].id;
    const appA = storeA.createApplication({
      workspaceId: wsA,
      name: 'Demo',
      slug: 'demo-app',
      description: 'demo',
      category: 'tool',
      language: 'typescript',
      techStack: ['typescript'],
      rootPath: 'applications/demo-app',
      githubRepo: 'Gowthamkumar09/VYNTHERYX',
      readmeMarkdown: '# Demo',
    });
    storeA.createMemoryNode({
      workspaceId: wsA,
      kind: 'insight',
      title: 'restart-proof memory',
      content: 'must survive sk-live-should-never-appear',
      tags: [],
      importance: 0.9,
      source: 'manual',
    });
    const session = storeA.createCognitiveSession({ workspaceId: wsA, title: 'cog' });
    storeA.appendCognitiveStep({
      sessionId: session.id,
      runId: 'run1',
      stepIndex: 0,
      type: 'reasoning',
      title: 'step',
      content: 'thinking',
    });
    const ts = storeA.createThinkSpace(wsA, 'operator canvas', '');
    storeA.createThinkSpaceNode(ts.id, { title: 'idea node', content: 'x' });
    storeA.createGrowthCampaignItem({
      workspaceId: wsA,
      applicationId: appA.id,
      channel: 'reddit',
      title: 'launch post',
      bodyMarkdown: 'hello',
      hashtags: [],
    });
    recordTrace({ ts: 123, kind: 'restart-trace', ok: true });

    const vaultA = vaultFor(storeA, github.fetchFn);
    const synced = await vaultA.syncNow();
    assert.equal(synced.lastError, null);
    assert.ok(synced.revision);
    assert.ok(
      github.comments.every((c) => !c.body.includes('restart-proof memory')),
      'plaintext must never reach GitHub comments',
    );
    assert.ok(
      github.comments.every((c) => !c.body.includes('sk-live-should-never-appear')),
    );

    // Fresh DB = host restart: new workspace/app/thinkspace seed ids.
    clearTracesForTest();
    const storeB = makeStore();
    const wsB = storeB.listWorkspaces()[0].id;
    assert.notEqual(wsB, wsA);
    storeB.createApplication({
      workspaceId: wsB,
      name: 'Demo',
      slug: 'demo-app',
      description: 'demo',
      category: 'tool',
      language: 'typescript',
      techStack: ['typescript'],
      rootPath: 'applications/demo-app',
      githubRepo: 'Gowthamkumar09/VYNTHERYX',
      readmeMarkdown: '# Demo',
    });
    const vaultB = vaultFor(storeB, github.fetchFn);
    const hydrated = await vaultB.hydrate(true);
    assert.equal(hydrated.lastError, null);
    assert.equal(storeB.listMemoryNodes(wsB)[0]?.title, 'restart-proof memory');
    assert.ok(!storeB.listMemoryNodes(wsB)[0]?.content.includes('sk-live-'));
    assert.equal(storeB.listCognitiveSessions(wsB).length, 1);
    assert.equal(storeB.listCognitiveSteps(session.id).length, 1);
    const canvases = storeB.listThinkSpaces(wsB);
    assert.deepEqual(canvases.map((c) => c.title).sort(), ['VYNTHERYX Innovation Canvas', 'operator canvas']);
    assert.equal(storeB.getThinkSpaceGraph(ts.id)?.nodes[0]?.title, 'idea node');
    assert.equal(storeB.listGrowthCampaigns(wsB)[0]?.title, 'launch post');
    assert.equal(listTraces()[0]?.kind, 'restart-trace');
    clearTracesForTest();
  });

  it('first configured startup writes the initial snapshot without an operator edit', async () => {
    clearTracesForTest();
    const github = fakeGithub();
    const store = makeStore();
    const vault = vaultFor(store, github.fetchFn);
    const hydrated = await vault.hydrate(true);
    assert.equal(hydrated.lastError, null);
    assert.equal(hydrated.pending, true);
    // scheduleSync debounces 1.5s; wait for the initial write to land.
    await new Promise((r) => setTimeout(r, 2200));
    assert.ok(github.comments.length >= 2, 'initial snapshot parts + manifest posted');
    assert.ok(github.comments.some((c) => c.body.includes('vyntheryx-state-vault-manifest')));
    assert.equal(vault.status().lastError, null);
    assert.ok(vault.status().revision);
    clearTracesForTest();
  });
});

describe('encoded-path auth + growth public stripping', () => {
  it('encoded API paths require the token; malformed cookie is 401 not 500', async () => {
    const { app, runtime } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: 'test-secret-token',
        githubToken: '',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    for (const url of [
      '/%61pi/v1/memory',
      '/api%2fv1/memory',
      '/%2561pi/v1/providers',
      '//api/v1/memory',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 401, url);
    }
    const malformed = await app.inject({
      method: 'GET',
      url: '/api/v1/memory',
      headers: { cookie: 'vyntheryx_operator=%E0%A4%A' },
    });
    assert.equal(malformed.statusCode, 401);

    const wsId = runtime.store.listWorkspaces()[0].id;
    const appRow = runtime.store.createApplication({
      workspaceId: wsId,
      name: 'Demo',
      slug: 'demo-app',
      description: 'demo',
      category: 'tool',
      language: 'typescript',
      techStack: ['typescript'],
      rootPath: 'applications/demo-app',
      githubRepo: 'Gowthamkumar09/VYNTHERYX',
      readmeMarkdown: '# Demo',
    });
    runtime.store.createGrowthCampaignItem({
      workspaceId: wsId,
      applicationId: appRow.id,
      channel: 'reddit',
      title: 'operator draft',
      bodyMarkdown: 'secret draft',
      hashtags: [],
    });
    const publicRes = await app.inject({ method: 'GET', url: '/api/v1/growth/overview' });
    assert.equal(publicRes.statusCode, 200);
    assert.deepEqual(publicRes.json().campaigns, []);
    assert.ok(!publicRes.body.includes('secret draft'));
    const operatorRes = await app.inject({
      method: 'GET',
      url: '/api/v1/growth/overview',
      headers: { authorization: 'Bearer test-secret-token' },
    });
    assert.equal(operatorRes.json().campaigns.length, 1);
    await app.close();
  });
});
