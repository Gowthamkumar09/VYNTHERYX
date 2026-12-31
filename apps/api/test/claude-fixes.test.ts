import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp, normalizedPathname, parseCookie } from '../src/app.js';

const base = {
  dbPath: ':memory:',
  apiToken: 'test-secret-token',
  envProviders: {
    groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
    groqModel: 'x', geminiApiKey: '', openaiApiKey: '',
    openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
  },
};

describe('Claude audit fixes', () => {
  it('encoded API paths cannot bypass operator auth', async () => {
    const { app } = await buildApp({ configOverrides: base, masterKeyBuffer: crypto.randomBytes(32), disableScheduler: true });
    for (const url of ['/%61pi/v1/providers', '/api%2fv1/providers', '//api/v1/providers', '/%61pi/v1/memory']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 401, url);
    }
    const write = await app.inject({ method: 'POST', url: '/%61pi/v1/providers', payload: {} });
    assert.equal(write.statusCode, 401);
    const wrong = await app.inject({ method: 'GET', url: '/api/v1/providers', headers: { authorization: 'Bearer wrong' } });
    assert.equal(wrong.statusCode, 401);
    const ok = await app.inject({ method: 'GET', url: '/%61pi/v1/providers', headers: { authorization: 'Bearer test-secret-token' } });
    assert.equal(ok.statusCode, 200);
    await app.close();
  });

  it('malformed cookie is invalid auth, not 500', async () => {
    assert.equal(parseCookie('vyntheryx_operator=%E0%A4%A', 'vyntheryx_operator'), '');
    const { app } = await buildApp({ configOverrides: base, masterKeyBuffer: crypto.randomBytes(32), disableScheduler: true });
    const res = await app.inject({ method: 'GET', url: '/api/v1/providers', headers: { cookie: 'vyntheryx_operator=%E0%A4%A' } });
    assert.equal(res.statusCode, 401);
    await app.close();
  });

  it('proxy trust without token never trusts forwarded loopback', async () => {
    const { app } = await buildApp({
      configOverrides: { ...base, apiToken: '', trustProxy: true },
      masterKeyBuffer: crypto.randomBytes(32), disableScheduler: true,
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/providers', headers: { 'x-forwarded-for': '127.0.0.1' } });
    assert.equal(res.statusCode, 401);
    await app.close();
  });

  it('provider baseUrl change requires key re-entry and HTTPS', async () => {
    const { app } = await buildApp({ configOverrides: base, masterKeyBuffer: crypto.randomBytes(32), disableScheduler: true });
    const auth = { authorization: 'Bearer test-secret-token' };
    const created = await app.inject({ method: 'POST', url: '/api/v1/providers', headers: auth,
      payload: { name: 'P', type: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-old', defaultModel: 'gpt-4o' } });
    assert.equal(created.statusCode, 201);
    const id = created.json().provider.id;
    const hijack = await app.inject({ method: 'PATCH', url: `/api/v1/providers/${id}`, headers: auth,
      payload: { baseUrl: 'https://evil.example/v1' } });
    assert.equal(hijack.statusCode, 400);
    const http = await app.inject({ method: 'PATCH', url: `/api/v1/providers/${id}`, headers: auth,
      payload: { baseUrl: 'http://evil.example/v1', apiKey: 'sk-new' } });
    assert.equal(http.statusCode, 400);
    const legit = await app.inject({ method: 'PATCH', url: `/api/v1/providers/${id}`, headers: auth,
      payload: { baseUrl: 'https://api.openai.com/v2', apiKey: 'sk-new' } });
    assert.equal(legit.statusCode, 200);
    const ollama = await app.inject({ method: 'POST', url: '/api/v1/providers', headers: auth,
      payload: { name: 'Local', type: 'ollama', baseUrl: 'http://127.0.0.1:11434', defaultModel: 'qwen3:8b' } });
    assert.equal(ollama.statusCode, 201);
    await app.close();
  });

  it('normalizedPathname decodes once and collapses slashes', () => {
    assert.equal(normalizedPathname('/%61pi//v1/providers?x=1'), '/api/v1/providers');
  });
});
