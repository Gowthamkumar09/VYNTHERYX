import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ModelGateway } from '../src/ai/gateway.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { redactSecrets } from '../src/security/validation.js';

function gatewayWith(envProviders: AppConfig['envProviders']): ModelGateway {
  const config = loadConfig({ dbPath: ':memory:', envProviders });
  const fakeStore = {
    getProviderSecret: () => null,
    getDefaultProviderSecret: () => null,
    listProviders: () => [],
  };
  return new ModelGateway(fakeStore as never, config);
}

const baseProviders: AppConfig['envProviders'] = {
  groqApiKey: '',
  groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b',
  geminiApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

describe('Groq preferred free provider', () => {
  it('reads GROQ_* env vars with Groq defaults', () => {
    const prev = { ...process.env };
    process.env.GROQ_API_KEY = 'test-groq-key';
    delete process.env.GROQ_BASE_URL;
    delete process.env.GROQ_MODEL;
    try {
      const config = loadConfig({ dbPath: ':memory:' });
      assert.equal(config.envProviders.groqApiKey, 'test-groq-key');
      assert.equal(
        config.envProviders.groqBaseUrl,
        'https://api.groq.com/openai/v1',
      );
      assert.equal(config.envProviders.groqModel, 'openai/gpt-oss-120b');
    } finally {
      process.env = prev;
    }
  });

  it('resolves Groq first when its key is set, ahead of Gemini/OpenAI', () => {
    const gateway = gatewayWith({
      ...baseProviders,
      groqApiKey: 'test-groq-key',
      geminiApiKey: 'test-gemini-key',
      openaiApiKey: 'test-openai-key',
    });
    const providers = gateway.getEnvironmentProviders();
    assert.deepEqual(
      providers.map((p) => p.id),
      ['env_groq', 'env_gemini', 'env_openai'],
    );
    const resolved = gateway.resolveProvider();
    assert.equal(resolved.id, 'env_groq');
    assert.equal(resolved.type, 'openai');
    assert.equal(resolved.baseUrl, 'https://api.groq.com/openai/v1');
    assert.equal(resolved.defaultModel, 'openai/gpt-oss-120b');
  });

  it('honours GROQ_MODEL / GROQ_BASE_URL overrides', () => {
    const gateway = gatewayWith({
      ...baseProviders,
      groqApiKey: 'test-groq-key',
      groqBaseUrl: 'https://example.invalid/v1',
      groqModel: 'some-other-model',
    });
    const resolved = gateway.resolveProvider('env_groq');
    assert.equal(resolved.baseUrl, 'https://example.invalid/v1');
    assert.equal(resolved.defaultModel, 'some-other-model');
  });

  it('falls back to existing providers when no Groq key is set', () => {
    const gateway = gatewayWith({
      ...baseProviders,
      geminiApiKey: 'test-gemini-key',
    });
    assert.deepEqual(
      gateway.getEnvironmentProviders().map((p) => p.id),
      ['env_gemini'],
    );
    assert.equal(gateway.resolveProvider().id, 'env_gemini');
  });

  it('redacts Groq keys from error text', () => {
    const leaked = `failed with gsk_${'a'.repeat(32)} in header`;
    assert.equal(redactSecrets(leaked).includes('gsk_'), false);
  });
});
