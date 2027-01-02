import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyProviderError,
  ModelGateway,
  validateJsonAgainstSchema,
} from '../src/ai/gateway.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { loadConfig, type AppConfig } from '../src/config.js';

const allKeys: AppConfig['envProviders'] = {
  groqApiKey: 'k1', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm-groq',
  geminiApiKey: 'k2', openaiApiKey: 'k3', openaiBaseUrl: 'https://api.openai.com/v1',
  cerebrasApiKey: 'k4', mistralApiKey: 'k5', openrouterApiKey: 'k6',
  togetherApiKey: 'k7', sambanovaApiKey: 'k8', huggingfaceApiKey: 'k9', metaApiKey: 'k10',
  anthropicApiKey: '', ollamaBaseUrl: 'http://127.0.0.1:11434',
};

/** Adapter whose behaviour is keyed by provider id. */
function fakeAdapter(
  behaviour: Record<string, string | Error>,
  calls: string[],
): ProviderAdapter {
  return {
    async generate(provider) {
      calls.push(provider.id);
      const outcome = behaviour[provider.id] ?? '{"ok":true}';
      if (outcome instanceof Error) throw outcome;
      return {
        text: outcome, thoughtSummary: '', toolCalls: [],
        tokensIn: 1, tokensOut: 1, latencyMs: 1, model: provider.defaultModel,
      };
    },
    async testConnection() {
      return { ok: true, latencyMs: 1, message: 'ok' };
    },
  };
}

function gatewayWith(
  behaviour: Record<string, string | Error>,
  calls: string[],
  envProviders: AppConfig['envProviders'] = allKeys,
): ModelGateway {
  const config = loadConfig({ dbPath: ':memory:', envProviders });
  const fakeStore = {
    getProviderSecret: () => null,
    getDefaultProviderSecret: () => null,
    listProviders: () => [],
  };
  const adapter = fakeAdapter(behaviour, calls);
  return new ModelGateway(
    fakeStore as never,
    config,
    { openai: adapter, gemini: adapter },
    async () => {},
  );
}

const msg = [{ role: 'user' as const, content: 'hi' }];

describe('10-provider fallback chain', () => {
  it('orders free-first: Groq, Gemini, OpenRouter, Cerebras, Mistral, Together, SambaNova, HuggingFace, Meta, OpenAI', () => {
    const calls: string[] = [];
    const gw = gatewayWith({}, calls);
    assert.deepEqual(
      gw.getEnvironmentProviders().map((p) => p.id),
      ['env_groq', 'env_gemini', 'env_openrouter', 'env_cerebras', 'env_mistral', 'env_together', 'env_sambanova', 'env_huggingface', 'env_meta', 'env_openai'],
    );
  });

  it('falls through rate-limit, auth and transient failures to the next provider', async () => {
    const calls: string[] = [];
    const gw = gatewayWith({
      env_groq: new Error('429 rate limit reached'),
      env_gemini: new Error('401 invalid api key'),
      env_openrouter: new Error('503 overloaded'),
      env_cerebras: '{"ok":"cerebras"}',
    }, calls);
    const res = await gw.generate({ messages: msg });
    assert.equal(res.provider.id, 'env_cerebras');
    assert.deepEqual(calls, ['env_groq', 'env_gemini', 'env_openrouter', 'env_cerebras']);
  });

  it('explicit providerId disables fallback', async () => {
    const calls: string[] = [];
    const gw = gatewayWith({ env_groq: new Error('429 rate limit') }, calls);
    await assert.rejects(
      gw.generate({ messages: msg, providerId: 'env_groq' }),
      /All AI providers failed/,
    );
    assert.deepEqual(calls, ['env_groq']);
  });

  it('generateJson excludes a provider that returned schema-breaking JSON', async () => {
    const calls: string[] = [];
    const gw = gatewayWith({
      env_groq: '{"wrong":1}',
      env_gemini: '{"name":"x","count":2}',
    }, calls);
    const { data, provider } = await gw.generateJson<{ name: string }>({
      messages: msg,
      jsonSchema: {
        type: 'object',
        required: ['name', 'count'],
        properties: { name: { type: 'string' }, count: { type: 'number' } },
      },
    });
    assert.equal(data.name, 'x');
    assert.equal(provider.id, 'env_gemini');
  });

  it('generateJson never returns schema-invalid JSON when fallbacks all fail', async () => {
    const calls: string[] = [];
    const down = new Error('401 invalid api key');
    const gw = gatewayWith({
      env_groq: '{"name":"x"}',
      env_gemini: down, env_openai: down, env_cerebras: down,
      env_mistral: down, env_openrouter: down, env_together: down,
      env_sambanova: down, env_huggingface: down, env_meta: down,
    }, calls);
    await assert.rejects(
      gw.generateJson<{ name: string }>({
        messages: msg,
        jsonSchema: {
          type: 'object',
          required: ['name', 'count'],
          properties: { name: { type: 'string' }, count: { type: 'number' } },
        },
      }),
      /schema validation failed.*count/,
    );
  });

  it('classifies errors and validates schema shapes', () => {
    assert.equal(classifyProviderError('400 json_validate_failed'), 'json');
    assert.equal(classifyProviderError('429 quota exceeded'), 'rate_limit');
    assert.equal(classifyProviderError('fetch failed'), 'transient');
    // Real 2026-12-26 Actions failures: empty balances must not retry as rate limits.
    assert.equal(classifyProviderError('429 {"error":{"message":"You have no credits remaining"}}'), 'no_credit');
    assert.equal(classifyProviderError('402 {"code":"PAYMENT_METHOD_REQUIRED","balance_units":0}'), 'no_credit');
    assert.equal(classifyProviderError('400 Your credit balance is too low to access the Anthropic API'), 'no_credit');
    assert.equal(classifyProviderError('404 This model is unavailable for free'), 'no_credit');
    assert.deepEqual(
      validateJsonAgainstSchema({ count: 'two' }, {
        type: 'object', required: ['name'],
        properties: { count: { type: 'number' } },
      }),
      ['missing required field "name"', 'field "count" must be number'],
    );
  });
});

describe('circuit breaker, timeout, free OpenRouter default', () => {
  it('skips no-credit providers on later calls in the same process', async () => {
    const calls: string[] = [];
    const gw = gatewayWith({
      env_groq: new Error('429 You have no credits remaining'),
      env_gemini: '{"ok":"gemini"}',
    }, calls);
    assert.equal((await gw.generate({ messages: msg })).provider.id, 'env_gemini');
    assert.equal((await gw.generate({ messages: msg })).provider.id, 'env_gemini');
    assert.deepEqual(calls, ['env_groq', 'env_gemini', 'env_gemini']);
  });

  it('times out a hung provider and falls through', async () => {
    const calls: string[] = [];
    const config = loadConfig({ dbPath: ':memory:', envProviders: allKeys });
    const fakeStore = { getProviderSecret: () => null, getDefaultProviderSecret: () => null, listProviders: () => [] };
    const hanging: ProviderAdapter = {
      generate: (provider) => {
        calls.push(provider.id);
        if (provider.id === 'env_groq') return new Promise(() => {});
        return Promise.resolve({ text: '{"ok":true}', thoughtSummary: '', toolCalls: [], tokensIn: 1, tokensOut: 1, latencyMs: 1, model: provider.defaultModel });
      },
      testConnection: async () => ({ ok: true, latencyMs: 1, message: 'ok' }),
    };
    const gw = new ModelGateway(fakeStore as never, config, { openai: hanging, gemini: hanging }, async () => {});
    const res = await gw.generate({ messages: msg, timeoutMs: 25 });
    assert.equal(res.provider.id, 'env_gemini');
    assert.deepEqual(calls, ['env_groq', 'env_gemini']);
  });

  it('includes non-default Providers & Models entries in the fallback chain', async () => {
    const calls: string[] = [];
    const config = loadConfig({
      dbPath: ':memory:',
      envProviders: { ...allKeys, geminiApiKey: '', openaiApiKey: '', cerebrasApiKey: '', mistralApiKey: '', openrouterApiKey: '', togetherApiKey: '', sambanovaApiKey: '', huggingfaceApiKey: '', metaApiKey: '' },
    });
    const dbProviders = [
      { id: 'prv_default', name: 'DB Default', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: 'k-db1', defaultModel: 'm1', isDefault: true, source: 'database' },
      { id: 'prv_extra', name: 'DB Extra', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: 'k-db2', defaultModel: 'm2', isDefault: false, source: 'database' },
      { id: 'prv_keyless', name: 'DB Keyless', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: '', defaultModel: 'm3', isDefault: false, source: 'database' },
    ];
    const fakeStore = {
      getProviderSecret: (id: string) => dbProviders.find((p) => p.id === id) ?? null,
      getDefaultProviderSecret: () => dbProviders[0],
      listProviders: () => dbProviders.map((p) => ({ id: p.id, name: p.name })),
    };
    const adapter = fakeAdapter({
      prv_default: new Error('429 rate limit reached'),
      env_groq: new Error('429 rate limit reached'),
      prv_extra: '{"ok":"db-extra"}',
    }, calls);
    const gw = new ModelGateway(fakeStore as never, config, { openai: adapter, gemini: adapter }, async () => {});
    // Keyless DB row is skipped; the extra UI-added API is actually tried.
    assert.deepEqual(gw.resolveProviderChain().map((p) => p.id), ['prv_default', 'prv_extra', 'env_groq']);
    const res = await gw.generate({ messages: msg });
    assert.equal(res.provider.id, 'prv_extra');
    // Primary stays first despite the smart router; DB extra is reached.
    assert.equal(calls[0], 'prv_default');
    assert.equal(calls[calls.length - 1], 'prv_extra');
  });

  it('single-provider cooldown error names the host-config trap and retry time', async () => {
    const calls: string[] = [];
    const gw = gatewayWith(
      { env_groq: new Error('429 rate limit reached') },
      calls,
      { ...allKeys, geminiApiKey: '', openaiApiKey: '', cerebrasApiKey: '', mistralApiKey: '', openrouterApiKey: '', togetherApiKey: '', sambanovaApiKey: '', huggingfaceApiKey: '', metaApiKey: '' },
    );
    await assert.rejects(gw.generate({ messages: msg }), /All AI providers failed/);
    await assert.rejects(
      gw.generate({ messages: msg }),
      /Only 1 provider is configured on this host \(Groq \(\.env\)\).*GitHub Actions secrets alone do not reach this server/s,
    );
    await assert.rejects(gw.generate({ messages: msg }), /Soonest retry in ~\d+s/);
    assert.deepEqual(calls, ['env_groq']);
  });

  it('defaults Meta to the Model API base URL and Standard-mode model', () => {
    const gw = gatewayWith({}, []);
    const meta = gw.getEnvironmentProviders().find((p) => p.id === 'env_meta');
    assert.equal(meta?.name, 'Meta Model API (.env)');
    assert.equal(meta?.type, 'openai');
    assert.equal(meta?.baseUrl, 'https://api.meta.ai/v1');
    assert.equal(meta?.defaultModel, 'muse-spark-1.3');
    // Pay-as-you-go: after every free fallback, before OpenAI/Anthropic.
    const ids = gw.getEnvironmentProviders().map((p) => p.id);
    assert.ok(ids.indexOf('env_meta') > ids.indexOf('env_huggingface'));
    assert.ok(ids.indexOf('env_meta') < ids.indexOf('env_openai'));
  });

  it('reads META_API_KEY (and MODEL_API_KEY alias) from the environment', () => {
    const prevMeta = process.env.META_API_KEY;
    const prevModel = process.env.MODEL_API_KEY;
    try {
      delete process.env.META_API_KEY;
      process.env.MODEL_API_KEY = 'alias-key';
      assert.equal(loadConfig({ dbPath: ':memory:' }).envProviders.metaApiKey, 'alias-key');
      process.env.META_API_KEY = 'primary-key';
      const cfg = loadConfig({ dbPath: ':memory:' });
      assert.equal(cfg.envProviders.metaApiKey, 'primary-key');
      assert.equal(cfg.envProviders.metaBaseUrl, 'https://api.meta.ai/v1');
      assert.equal(cfg.envProviders.metaModel, 'muse-spark-1.3');
    } finally {
      if (prevMeta === undefined) delete process.env.META_API_KEY; else process.env.META_API_KEY = prevMeta;
      if (prevModel === undefined) delete process.env.MODEL_API_KEY; else process.env.MODEL_API_KEY = prevModel;
    }
  });

  it('defaults OpenRouter to the free-models router slug', () => {
    const calls: string[] = [];
    const gw = gatewayWith({}, calls);
    const or = gw.getEnvironmentProviders().find((p) => p.id === 'env_openrouter');
    assert.equal(or?.defaultModel, 'openrouter/free');
    assert.equal(gw.getEnvironmentProviders()[1].id, 'env_gemini');
  });
});
