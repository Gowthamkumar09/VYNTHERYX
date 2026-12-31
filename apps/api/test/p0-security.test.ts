import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { OperatorSessionStore } from '../src/security/auth-hardening.js';
import { buildChildEnv } from '../src/security/child-env.js';
import { safeResolveWithin } from '../src/security/validation.js';

test('child env allowlist never inherits host secrets', () => {
  const env = buildChildEnv({ PORT: '4410' }, {
    PATH: '/usr/bin', GITHUB_TOKEN: 'secret', GROQ_API_KEY: 'secret',
    VYNTHERYX_API_TOKEN: 'secret', NODE_OPTIONS: '--require evil',
  } as NodeJS.ProcessEnv);
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.PORT, '4410');
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.GROQ_API_KEY, undefined);
  assert.equal(env.VYNTHERYX_API_TOKEN, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
});

test('operator session is signed, expiring, revocable, not the raw token', () => {
  const token = 'operator-secret-value';
  const store = new OperatorSessionStore();
  const session = store.create(token, 1_000);
  assert.ok(!session.includes(token));
  assert.equal(store.verify(session, token, 2_000), true);
  assert.equal(store.verify(session, token, 1_000 + 13 * 3600_000), true, 'still valid after 13h');
  assert.equal(store.verify(session, token, 1_000 + 29 * 24 * 3600_000), true, 'still valid at 29d');
  assert.equal(store.verify(session, token, 1_000 + 31 * 24 * 3600_000), false, 'expired at 31d');
  // Stateless: a fresh store (host restart/redeploy) still verifies.
  assert.equal(new OperatorSessionStore().verify(session, token, 2_000), true, 'survives restart');
  assert.equal(store.verify(token, token, 2_000), false);
  assert.equal(store.verify(session, 'rotated-token', 2_000), false);
  store.revoke(session);
  assert.equal(store.verify(session, token, 2_000), false);
});

test('safeResolveWithin rejects traversal and symlink escape', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-root-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-out-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
  assert.throws(() => safeResolveWithin(root, '../secret.txt'));
  assert.throws(() => safeResolveWithin(root, 'link.txt'), /Symlink escapes/);
  fs.writeFileSync(path.join(root, 'ok.txt'), 'ok');
  assert.equal(fs.readFileSync(safeResolveWithin(root, 'ok.txt'), 'utf8'), 'ok');
});

test('body limit 413 and auth rate limit 429', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-app-'));
  const { app } = await buildApp({
    disableScheduler: true,
    masterKeyBuffer: crypto.randomBytes(32),
    configOverrides: {
      dbPath: ':memory:', apiToken: 'test-operator-token', isProduction: true,
      reportsDir: dir,
      envProviders: { groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm', geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '', ollamaBaseUrl: 'http://127.0.0.1:11434' },
    },
  });
  try {
    const big = await app.inject({
      method: 'POST', url: '/api/v1/auth/session',
      payload: { token: 'x'.repeat(1024 * 1024 + 10) },
    });
    assert.equal(big.statusCode, 413);
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const res = await app.inject({
        method: 'POST', url: '/api/v1/auth/session', payload: { token: 'wrong' },
      });
      last = res.statusCode;
    }
    assert.equal(last, 429);
    // Stateless session: a cookie signed with the operator token is
    // accepted by a fresh process (restart/redeploy keeps the login);
    // one signed with any other token is not.
    const restarted = new OperatorSessionStore().create('test-operator-token');
    const res = await app.inject({
      method: 'GET', url: '/api/v1/providers',
      headers: { cookie: `vyntheryx_operator=${encodeURIComponent(restarted)}` },
    });
    assert.equal(res.statusCode, 200, 'session survives restart');
    const forged = new OperatorSessionStore().create('not-the-token');
    const bad = await app.inject({
      method: 'GET', url: '/api/v1/providers',
      headers: { cookie: `vyntheryx_operator=${encodeURIComponent(forged)}` },
    });
    assert.equal(bad.statusCode, 401);
  } finally { await app.close(); }
});
