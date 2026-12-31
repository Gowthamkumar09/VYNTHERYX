import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { EmbeddingService } from '../src/ai/embeddings.js';
import { estimateCallCostUsd, ModelGateway } from '../src/ai/gateway.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import { AppRepoPublisher, appRepoConfigFromEnv } from '../src/engine/app-repo-publisher.js';
import { sandboxPlan } from '../src/engine/next-level.js';
import { SecretVault } from '../src/security/vault.js';
import { assertPublicWebUrl, isBlockedIpAddress, ToolRegistry } from '../src/tools/registry.js';

describe('ChatGPT-review fixes: SSRF', () => {
  it('blocks private/reserved IPv4 and IPv6 incl. mapped forms', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
      '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1',
      '::ffff:127.0.0.1', '::ffff:169.254.169.254', '2001:db8::1']) {
      assert.equal(isBlockedIpAddress(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      assert.equal(isBlockedIpAddress(ip), false, ip);
    }
  });

  it('refuses public name resolving to private IP, credentials, bad scheme', async () => {
    await assert.rejects(
      assertPublicWebUrl('https://evil.example/', async () => [{ address: '169.254.169.254' }]),
      /private or reserved/,
    );
    await assert.rejects(
      assertPublicWebUrl('https://ok.example/', async () => [{ address: '8.8.8.8' }, { address: '::1' }]),
      /private or reserved/,
    );
    await assert.rejects(assertPublicWebUrl('https://user:pass@ok.example/'), /credentials/);
    await assert.rejects(assertPublicWebUrl('file:///etc/passwd'), /Only http/);
    const ok = await assertPublicWebUrl('https://ok.example/x', async () => [{ address: '93.184.216.34' }]);
    assert.equal(ok.hostname, 'ok.example');
  });

  it('web_fetch revalidates redirects and refuses bounce to loopback', async () => {
    const db = openDatabase(':memory:');
    const store = new VyntheryxStore(db, new SecretVault(crypto.randomBytes(32)));
    const ws = store.bootstrapDefaults();
    const empty: AppConfig['envProviders'] = {
      groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm',
      geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1',
      anthropicApiKey: '', ollamaBaseUrl: 'http://127.0.0.1:11434',
    };
    const gateway = new ModelGateway(store, loadConfig({ dbPath: ':memory:', envProviders: empty }));
    let fetches = 0;
    const tools = new ToolRegistry(store, new EmbeddingService(gateway), {
      resolve: async () => [{ address: '93.184.216.34' }],
      fetchFn: (async () => {
        fetches++;
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:4310/api/v1/health' } });
      }) as typeof fetch,
    });
    const res = await tools.execute('web_fetch', { url: 'https://ok.example/' }, { workspaceId: ws.id });
    assert.equal(res.ok, false);
    assert.match(String((res.data as { error: string }).error), /private or loopback/);
    assert.equal(fetches, 1); // redirect target never fetched
    db.close();
  });
});

describe('ChatGPT-review fixes: strict JSON + model cost', () => {
  it('generateJson never returns schema-invalid data', async () => {
    const envProviders: AppConfig['envProviders'] = {
      groqApiKey: 'k', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm',
      geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1',
      anthropicApiKey: '', ollamaBaseUrl: 'http://127.0.0.1:11434',
    };
    const adapter: ProviderAdapter = {
      generate: async (provider) => ({
        text: '{"name":"x"}', thoughtSummary: '', toolCalls: [],
        tokensIn: 1, tokensOut: 1, latencyMs: 1, model: provider.defaultModel,
      }),
      testConnection: async () => ({ ok: true, latencyMs: 1, message: 'ok' }),
    };
    const fakeStore = { getProviderSecret: () => null, getDefaultProviderSecret: () => null, listProviders: () => [] };
    const gw = new ModelGateway(fakeStore as never,
      loadConfig({ dbPath: ':memory:', envProviders }),
      { openai: adapter, gemini: adapter }, async () => {});
    await assert.rejects(
      gw.generateJson({ messages: [{ role: 'user', content: 'hi' }],
        jsonSchema: { type: 'object', required: ['name', 'count'],
          properties: { name: { type: 'string' }, count: { type: 'number' } } } }),
      /schema validation failed.*count/,
    );
  });

  it('cost estimate is model-aware, free models are zero', () => {
    const mini = estimateCallCostUsd('openai', 1_000_000, 1_000_000, 'gpt-4o-mini');
    const full = estimateCallCostUsd('openai', 1_000_000, 1_000_000, 'gpt-4o');
    assert.ok(full > mini * 5, `${full} vs ${mini}`);
    assert.equal(estimateCallCostUsd('openai', 1_000_000, 1_000_000, 'openrouter/free'), 0);
    assert.equal(estimateCallCostUsd('ollama', 1_000_000, 1_000_000, 'qwen3:8b'), 0);
  });
});

describe('ChatGPT-review fixes: sandbox caps + publisher approval', () => {
  it('sandbox forces heap cap and rejects caller override', () => {
    const plan = sandboxPlan('node', ['script.mjs']);
    assert.equal(plan.allowed, true);
    assert.ok(plan.effectiveArgs.includes('--max-old-space-size=256'));
    assert.ok(plan.effectiveArgs.includes('--permission'));
    assert.equal(plan.resourceLimits.maxOldSpaceMb, 256);
    assert.match(plan.isolation, /loopback-only/);
    assert.equal(sandboxPlan('node', ['--max-old-space-size=8192', 'script.mjs']).allowed, false);
  });

  it('publisher approval gate skips unapproved slug with zero API calls', async () => {
    const cfg = appRepoConfigFromEnv({
      VYNTHERYX_CREATE_APP_REPOS: '1', VYNTHERYX_GITHUB_PAT: 'x',
      VYNTHERYX_PUBLISH_REQUIRE_APPROVAL: '1',
      VYNTHERYX_PUBLISH_APPROVED_SLUGS: 'other-app',
    });
    assert.equal(cfg.requireApproval, true);
    assert.deepEqual(cfg.approvedSlugs, ['other-app']);
    let calls = 0;
    const res = await new AppRepoPublisher(cfg, {
      fetchFn: (async () => { calls++; return new Response('{}', { status: 200 }); }) as typeof fetch,
    }).publish({ owner: 'Gowthamkumar09', slug: 'demo-app',
      files: [{ path: 'README.md', content: '# demo' }] });
    assert.equal(res.status, 'skipped');
    assert.match(res.reason, /operator approval required/);
    assert.equal(calls, 0);
  });
});
