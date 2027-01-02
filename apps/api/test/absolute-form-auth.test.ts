import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { canonicalPathname } from '../src/security/operator-session.js';

const emptyProviders: AppConfig['envProviders'] = {
  groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

/** Raw-socket request so the absolute-form target reaches Node untouched. */
function rawRequest(port: number, requestTarget: string, method = 'GET', body = ''): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.end(
        `${method} ${requestTarget} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
          `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` +
          `Connection: close\r\n\r\n${body}`,
      );
    });
    let data = '';
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('end', () => resolve(Number(data.split(' ')[1])));
    socket.on('error', reject);
  });
}

describe('absolute-form request target auth (critical bypass regression)', () => {
  it('canonicalPathname strips scheme+host from absolute-form targets', () => {
    assert.equal(canonicalPathname('http://attacker.example/api/v1/providers'), '/api/v1/providers');
    assert.equal(canonicalPathname('https://attacker.example:8443/api/v1/admin/audit?x=1'), '/api/v1/admin/audit');
    assert.equal(canonicalPathname('//attacker.example/api/v1/providers'), '/api/v1/providers');
    assert.equal(canonicalPathname('///api/v1/providers'), '/api/v1/providers');
    assert.equal(canonicalPathname('http://attacker.example/%61pi/v1/providers'), '/api/v1/providers');
    assert.equal(canonicalPathname('/api/v1/providers'), '/api/v1/providers');
  });

  it('anonymous absolute-form requests get 401, unknown route 404', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:', envProviders: emptyProviders,
        stateVaultEnabled: false, apiToken: 'primary-admin-token-123',
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      await app.listen({ port: 0, host: '127.0.0.1' });
      const address = app.server.address();
      assert.ok(address && typeof address === 'object');
      const port = address.port;
      assert.equal(await rawRequest(port, 'http://attacker.example/api/v1/providers'), 401);
      assert.equal(await rawRequest(port, 'http://attacker.example/api/v1/admin/audit'), 401);
      assert.equal(
        await rawRequest(port, 'http://attacker.example/api/v1/workspaces', 'POST', '{"name":"pwned"}'),
        401,
      );
      assert.equal(await rawRequest(port, 'http://attacker.example/api/v1/nonexistent'), 404);
      // Origin-form behaviour unchanged.
      assert.equal(await rawRequest(port, '/api/v1/providers'), 401);
      assert.equal(await rawRequest(port, '/api/v1/nonexistent'), 404);
    } finally {
      await app.close();
    }
  });
});
