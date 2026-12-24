import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  assertBranchName,
  assertGithubFullName,
  assertRelativePath,
  redactSecrets,
  ValidationError,
} from '../src/security/validation.js';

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

describe('input validation (issue #3)', () => {
  it('accepts well-formed owner/repo, branch and relative paths', () => {
    assert.deepEqual(assertGithubFullName('Gowthamkumar09/VYNTHERYX'), {
      owner: 'Gowthamkumar09',
      repo: 'VYNTHERYX',
      fullName: 'Gowthamkumar09/VYNTHERYX',
    });
    assert.equal(assertBranchName('fix/issue-3_validation'), 'fix/issue-3_validation');
    assert.equal(assertRelativePath('agents/research-agent/README.md'), 'agents/research-agent/README.md');
  });

  it('rejects malformed owner/repo identifiers with HTTP 400', () => {
    for (const bad of [
      '../etc/passwd',
      'owner/repo/extra',
      'owner',
      '-owner/repo',
      'owner-/repo',
      'own er/repo',
      'owner/repo;rm -rf /',
      'owner/..',
      'owner/repo.git',
      '/repo',
      'owner/',
      'owner/repo\0x',
    ]) {
      assert.throws(
        () => assertGithubFullName(bad),
        (err: unknown) =>
          err instanceof ValidationError && err.statusCode === 400,
        `expected rejection: ${JSON.stringify(bad)}`,
      );
    }
  });

  it('rejects traversal, absolute and null-byte paths with HTTP 400', () => {
    for (const bad of [
      '../secret.txt',
      'a/../../secret.txt',
      '/etc/passwd',
      'C:\\windows\\win.ini',
      'a\\b.txt',
      './file.txt',
      'a//b.txt',
      'file.txt\0.png',
      '',
    ]) {
      assert.throws(
        () => assertRelativePath(bad),
        (err: unknown) =>
          err instanceof ValidationError && err.statusCode === 400,
        `expected rejection: ${JSON.stringify(bad)}`,
      );
    }
  });

  it('rejects dangerous branch names', () => {
    for (const bad of ['-rf', 'a..b', 'a b', 'a;rm', 'a@{1}', '/main', 'main/', 'a//b', 'x.lock', 'a\0b']) {
      assert.throws(() => assertBranchName(bad), ValidationError, `expected rejection: ${JSON.stringify(bad)}`);
    }
  });

  it('redacts tokens and authorization headers', () => {
    const ghp = 'ghp_' + 'A'.repeat(36);
    const pat = 'github_pat_' + 'B'.repeat(30);
    const out = redactSecrets(
      `Authorization: Bearer ${ghp} token=${pat} url=https://x-access-token:${ghp}@github.com/o/r.git key=sk-ant-${'C'.repeat(24)}`,
      [ghp],
    );
    assert.ok(!out.includes(ghp));
    assert.ok(!out.includes(pat));
    assert.ok(!out.includes('sk-ant-'));
    assert.ok(out.includes('[REDACTED]'));
  });
});

describe('API authentication', () => {
  it('public read-only GETs open, writes and sensitive GETs require token', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: 'test-secret-token',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(health.statusCode, 200);

    for (const url of ['/api/v1/workspaces','/api/v1/agents','/api/v1/agents/registry','/api/v1/tools','/api/v1/ecosystem/overview','/api/v1/global/overview','/api/v1/growth/overview','/api/v1/deployment/overview','/api/v1/scheduler/overview']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
    }
    const wsId = (await app.inject({ method: 'GET', url: '/api/v1/workspaces' })).json().workspaces[0].id;
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/workspaces/${wsId}/metrics` })).statusCode, 200);
    for (const url of ['/api/v1/providers','/api/v1/providers/usage','/api/v1/memory','/api/v1/github/status',`/api/v1/workspaces/${wsId}/settings`]) {
      assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401, url);
    }
    for (const [method,url] of [['POST','/api/v1/workspaces'],['POST','/api/v1/agents'],['POST','/api/v1/scheduler/trigger'],['POST','/api/v1/github/init'],['DELETE','/api/v1/memory/x'],['PATCH',`/api/v1/workspaces/${wsId}/settings`]] as const) {
      assert.equal((await app.inject({ method, url, payload: {} })).statusCode, 401, `${method} ${url}`);
    }
    const wrong = await app.inject({
      method: 'GET',
      url: '/api/v1/providers',
      headers: { authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrong.statusCode, 401);

    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/workspaces',
      headers: { authorization: 'Bearer test-secret-token' },
    });
    assert.equal(ok.statusCode, 200);

    await app.close();
  });

  it('fails closed for non-loopback requests when no token is configured', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: '',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });

    const loopback = await app.inject({ method: 'GET', url: '/api/v1/workspaces' });
    assert.equal(loopback.statusCode, 200);

    const remote = await app.inject({
      method: 'GET',
      url: '/api/v1/providers',
      remoteAddress: '203.0.113.10',
    });
    assert.equal(remote.statusCode, 401);

    const remoteHealth = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '203.0.113.10',
    });
    assert.equal(remoteHealth.statusCode, 200);

    await app.close();
  });

  it('returns HTTP 400 for a malformed repoFullName on ecosystem issue creation', async () => {
    const { app, runtime } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: '',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    const wsId = runtime.store.listWorkspaces()[0].id;

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/ecosystem/issues',
      payload: {
        workspaceId: wsId,
        repoFullName: '../../etc/passwd',
        title: 'Traversal attempt',
        problem: 'should be rejected before any GitHub call',
        expectedBehavior: 'HTTP 400',
        acceptanceCriteria: ['rejected'],
        category: 'security',
        priority: 'critical',
      },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'VALIDATION_ERROR');

    await app.close();
  });

  it('does not reflect disallowed CORS origins', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: '',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });

    const evil = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'https://evil.example' },
    });
    assert.notEqual(evil.headers['access-control-allow-origin'], 'https://evil.example');

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'http://localhost:5173' },
    });
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173');

    await app.close();
  });
});
