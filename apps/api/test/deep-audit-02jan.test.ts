import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ModelGateway } from '../src/ai/gateway.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { schedulerDuplicationBlocked } from '../src/engine/scheduler.js';

const onlyGroq = {
  groqApiKey: 'k', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm',
  geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1',
  cerebrasApiKey: '', mistralApiKey: '', openrouterApiKey: '', togetherApiKey: '',
  sambanovaApiKey: '', huggingfaceApiKey: '', metaApiKey: '', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
} as never;

function seqGateway(outcomes: Array<string | Error>, calls: number[]) {
  const adapter: ProviderAdapter = {
    async generate(provider) {
      calls.push(1);
      const o = outcomes.shift() ?? '{"ok":true}';
      if (o instanceof Error) throw o;
      return { text: o, thoughtSummary: '', toolCalls: [], tokensIn: 1, tokensOut: 1, latencyMs: 1, model: provider.defaultModel };
    },
    async testConnection() { return { ok: true, latencyMs: 1, message: 'ok' }; },
  };
  const store = { getProviderSecret: () => null, getDefaultProviderSecret: () => null, listProviders: () => [] };
  return new ModelGateway(store as never, loadConfig({ dbPath: ':memory:', envProviders: onlyGroq }), { openai: adapter, gemini: adapter }, async () => {});
}
const msg = [{ role: 'user' as const, content: 'hi' }];
const schema = { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } };

describe('deep audit 02jan', () => {
  it('#57 retries provider json_validate_failed then succeeds', async () => {
    const calls: number[] = [];
    const gw = seqGateway([new Error('400 json_validate_failed'), '{"ok":true}'], calls);
    const { data } = await gw.generateJson<{ ok: boolean }>({ messages: msg, jsonSchema: schema });
    assert.equal(data.ok, true); assert.equal(calls.length, 2);
  });
  it('#57 never retries auth, preserves original error', async () => {
    const calls: number[] = [];
    const gw = seqGateway([new Error('401 invalid api key')], calls);
    await assert.rejects(gw.generateJson({ messages: msg, jsonSchema: schema }), /401|All AI providers/);
    assert.equal(calls.length, 1);
  });
  it('scheduler duplication guard blocks in Actions only', () => {
    assert.equal(schedulerDuplicationBlocked({ GITHUB_ACTIONS: 'true' } as never), true);
    assert.equal(schedulerDuplicationBlocked({} as never), false);
    assert.equal(schedulerDuplicationBlocked({ GITHUB_ACTIONS: 'true', VYNTHERYX_ALLOW_SCHEDULER_IN_ACTIONS: '1' } as never), false);
  });
  it('Zod error details never echo submitted secret values', async () => {
    process.env.VYNTHERYX_API_TOKEN = 'test-token-deep-audit';
    const { app } = await buildApp({ dbPath: ':memory:' } as never);
    try {
      const secret = 'sk-SUPERSECRETVALUE123456';
      const res = await app.inject({
        method: 'POST', url: '/api/v1/agents',
        headers: { authorization: 'Bearer test-token-deep-audit' },
        payload: { name: 12345, apiKey: secret },
      });
      assert.equal(res.statusCode, 400);
      assert.ok(!res.body.includes(secret), 'secret echoed in validation error');
      assert.ok(!res.body.includes('12345'), 'submitted value echoed');
    } finally { await app.close(); delete process.env.VYNTHERYX_API_TOKEN; }
  });
});
