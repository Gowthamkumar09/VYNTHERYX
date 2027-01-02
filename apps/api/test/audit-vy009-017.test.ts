import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildApp } from '../src/app.js';
import { ModelGateway } from '../src/ai/gateway.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { loadConfig, parseOperatorAccounts, type AppConfig } from '../src/config.js';
import { OperatorSessionStore, RateLimiter } from '../src/security/auth-hardening.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const readRepo = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-vy009-'));

describe('VY-009 revocation is validated, expiry-pruned and hard-capped', () => {
  it('only signed, well-shaped, unexpired sessions enter the map', () => {
    const store = new OperatorSessionStore(60_000, 3);
    const creds = { primaryToken: 'operator-token', accounts: [] };
    const cookie = store.create('operator-token', 1_000);
    // Arbitrary / unsigned / malformed / oversized sids: rejected.
    const forged = `v1.${'A'.repeat(43)}.${61_000}.${'B'.repeat(43)}`;
    assert.equal(store.revoke(forged, creds, 2_000), false, 'unsigned sid');
    assert.equal(store.revoke('v1.short.61000.sig', creds, 2_000), false, 'malformed');
    assert.equal(store.revoke(`v1.${'A'.repeat(5000)}.61000.${'B'.repeat(43)}`, creds, 2_000), false, 'oversized');
    assert.equal(store.revoke('garbage', creds, 2_000), false);
    assert.equal(store.size, 0);
    // Expired and far-future sessions need/are allowed no entry.
    assert.equal(store.revoke(cookie, creds, 62_000), false, 'already expired');
    const farFuture = store.create('operator-token', 10_000_000);
    assert.equal(store.revoke(farFuture, creds, 2_000), false, 'expiry beyond ttl+skew');
    // Genuine logout revokes; entry prunes at its own expiry.
    assert.equal(store.revoke(cookie, creds, 2_000), true);
    assert.equal(store.verify(cookie, 'operator-token', 3_000), false, 'revoked');
    assert.equal(store.size, 1);
    store.verify(cookie, 'operator-token', 62_000);
    assert.equal(store.size, 0, 'expired revocation pruned');
  });

  it('hard cap evicts oldest; named v2 sessions revoke too', () => {
    const store = new OperatorSessionStore(60_000, 3);
    const creds = { primaryToken: 'operator-token', accounts: [] };
    const cookies = Array.from({ length: 5 }, () => store.create('operator-token', 1_000));
    for (const c of cookies) assert.equal(store.revoke(c, creds, 2_000), true);
    assert.equal(store.size, 3, 'never exceeds cap');
    assert.equal(store.verify(cookies[4], 'operator-token', 3_000), false, 'newest stays revoked');
    assert.equal(store.verify(cookies[0], 'operator-token', 3_000), true, 'oldest evicted (bounded-memory tradeoff)');

    const accounts = parseOperatorAccounts('bob|operator|operator-token-1234');
    const v2 = store.createFor('bob', 'operator', 'operator-token-1234', 1_000);
    assert.equal(store.revoke(v2, { primaryToken: '', accounts }, 2_000), true);
    assert.equal(store.verifyIdentity(v2, '', accounts, 3_000), null, 'v2 revoked');
  });
});

describe('VY-010 rate limiter hard cap with LRU eviction', () => {
  it('map never exceeds cap; recently-hit keys survive', () => {
    const limiter = new RateLimiter(2, 60_000, 3);
    limiter.hit('a', 0); limiter.hit('a', 0);
    limiter.hit('b', 0); limiter.hit('c', 0);
    assert.ok(limiter.hit('a', 0) > 0, 'a over limit, and refreshed to MRU');
    limiter.hit('d', 0); // evicts b (LRU), not a
    assert.equal(limiter.size, 3);
    assert.ok(limiter.retryAfter('a', 0) > 0, 'a retained with its count');
    assert.equal(limiter.retryAfter('b', 0), 0, 'b evicted');
    for (let i = 0; i < 100; i++) limiter.hit(`ip-${i}`, 0);
    assert.equal(limiter.size, 3, 'hard cap under cardinality flood');
  });
});

describe('VY-011 generateJson does not mask provider errors', () => {
  it('schema failure then provider failure reports both, provider first', async () => {
    const outcomes: Array<string | Error> = ['{"ok":"no"}', new Error('401 invalid api key')];
    const calls: number[] = [];
    const adapter: ProviderAdapter = {
      async generate(provider) {
        calls.push(1);
        const o = outcomes.shift() ?? '{"ok":true}';
        if (o instanceof Error) throw o;
        return { text: o, thoughtSummary: '', toolCalls: [], tokensIn: 1, tokensOut: 1, latencyMs: 1, model: provider.defaultModel };
      },
      async testConnection() { return { ok: true, latencyMs: 1, message: 'ok' }; },
    };
    const onlyGroq = {
      groqApiKey: 'k', groqBaseUrl: 'https://api.groq.com/openai/v1', groqModel: 'm',
      geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1',
      cerebrasApiKey: '', mistralApiKey: '', openrouterApiKey: '', togetherApiKey: '',
      sambanovaApiKey: '', huggingfaceApiKey: '', metaApiKey: '', anthropicApiKey: '',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
    } as never;
    const store = { getProviderSecret: () => null, getDefaultProviderSecret: () => null, listProviders: () => [] };
    const gw = new ModelGateway(store as never, loadConfig({ dbPath: ':memory:', envProviders: onlyGroq }), { openai: adapter, gemini: adapter }, async () => {});
    const schema = { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } };
    await assert.rejects(
      gw.generateJson({ messages: [{ role: 'user', content: 'hi' }], jsonSchema: schema }),
      (err: Error & { previousError?: Error; cause?: Error }) => {
        assert.match(err.message, /401|All AI providers/, 'current provider failure named');
        assert.match(err.message, /schema validation failed/, 'earlier schema failure retained');
        assert.match(String(err.previousError?.message ?? err.cause?.message), /schema validation/);
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });
});

describe('VY-012 agent test runner timeout', () => {
  it('hung suite is killed and reported as timed out', async () => {
    const runner = await import(pathToFileURL(path.join(repoRoot, 'scripts/run-agent-tests.mjs')).href);
    assert.equal(runner.agentTestTimeoutMs({}), 180_000);
    assert.equal(runner.agentTestTimeoutMs({ VYNTHERYX_AGENT_TEST_TIMEOUT_MS: '5000' }), 5_000);
    assert.equal(runner.agentTestTimeoutMs({ VYNTHERYX_AGENT_TEST_TIMEOUT_MS: 'junk' }), 180_000);
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'test'));
    fs.writeFileSync(
      path.join(dir, 'test', 'hang.test.mjs'),
      "import test from 'node:test';\ntest('hangs', async () => { await new Promise((r) => setTimeout(r, 60_000)); });\n",
    );
    const started = Date.now();
    const res = runner.runAgentSuite({ cwd: dir, testFiles: ['hang.test.mjs'], timeoutMs: 500 });
    assert.equal(res.timedOut, true);
    assert.ok(Date.now() - started < 10_000, 'killed promptly, not after 60s');
  });
});

describe('VY-013 metadata JSON fixed + validator', () => {
  it('both meta files parse; validator catches bad JSON and passes repo', async () => {
    for (const rel of [
      'applications/websitebench-devtool/vyntheryx.meta.json',
      'applications/ask-twice-scoring-sdk/vyntrix.meta.json',
    ]) {
      const parsed = JSON.parse(readRepo(rel));
      assert.equal(parsed.createdBy, 'VYNTHERYX AI', rel);
      assert.ok(parsed.name, rel);
    }
    const validator = await import(pathToFileURL(path.join(repoRoot, 'scripts/validate-json.mjs')).href);
    const repo = validator.findInvalidJson(repoRoot);
    assert.ok(repo.checked >= 84, `checked ${repo.checked}`);
    assert.deepEqual(repo.invalid, []);
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'bad.meta.json'), '{\\n  \\"name\\": \\"x\\"\\n}');
    fs.writeFileSync(path.join(dir, 'good.json'), '{"ok":true}');
    const found = validator.findInvalidJson(dir);
    assert.equal(found.checked, 2);
    assert.equal(found.invalid.length, 1);
    assert.match(found.invalid[0].file, /bad\.meta\.json/);
    const pkg = JSON.parse(readRepo('package.json'));
    assert.match(pkg.scripts.test, /validate-json\.mjs/, 'CI npm test validates JSON');
    assert.equal(pkg.scripts['validate:json'], 'node scripts/validate-json.mjs');
  });
});

describe('VY-015/016 already fixed in e2c0d68 (verify, do not redo)', () => {
  it('hydration timer cleared in finally; Zod details sanitized', () => {
    const app = readRepo('apps/api/src/app.ts');
    assert.match(app, /hydrateTimer = setTimeout\(resolve, 8000\)/);
    assert.match(app, /finally \{\s*if \(hydrateTimer\) clearTimeout\(hydrateTimer\);/);
    assert.match(app, /details: err\.issues\.map\(\(i\) => \(\{\s*code: i\.code,\s*path: i\.path,\s*message: redactSecrets\(i\.message\),\s*\}\)\)/);
    assert.ok(!app.includes('details: err.issues,'), 'raw Zod issues not returned');
    // Functional Zod secret-echo coverage lives in deep-audit-02jan.test.ts.
    assert.match(readRepo('apps/api/test/deep-audit-02jan.test.ts'), /Zod error details never echo/);
  });
});

describe('VY-014 named operators + VY-017 sandbox run + VY-009 logout route', () => {
  it('named operator/admin recognised on public reads; viewer/anon are not', async () => {
    const root = tmp();
    const reportsDir = path.join(root, 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(
      path.join(reportsDir, 'issue-scout.json'),
      JSON.stringify({ issues: [], proposals: [], solveRun: { id: 'run-1' } }),
    );
    fs.writeFileSync(path.join(root, 'hello.mjs'), "console.log('hello-sandbox');\n");
    const emptyProviders: AppConfig['envProviders'] = {
      groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
      groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
      openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
    };
    const accounts = parseOperatorAccounts(
      'alice|viewer|viewer-token-123456;bob|operator|operator-token-1234;carol|admin|admin-token-1234567',
    );
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:', reportsDir, apiToken: 'primary-admin-token-123',
        operatorAccounts: accounts, stateVaultEnabled: false, envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
    try {
      // Growth overview (public read, operator fields gated route-locally)
      const growth = async (headers: Record<string, string> = {}) => {
        const res = await app.inject({ method: 'GET', url: '/api/v1/growth/overview', headers });
        assert.equal(res.statusCode, 200, res.body);
        return Boolean(res.json().persistence?.vault); // vault only exposed to operators
      };
      assert.equal(await growth(), false, 'anon');
      assert.equal(await growth(bearer('viewer-token-123456')), false, 'viewer');
      assert.equal(await growth(bearer('operator-token-1234')), true, 'named operator');
      assert.equal(await growth(bearer('admin-token-1234567')), true, 'named admin');
      assert.equal(await growth(bearer('primary-admin-token-123')), true, 'primary');

      // Scout proposals/solveRun visibility follows the same identity.
      const scout = async (headers: Record<string, string> = {}) =>
        (await app.inject({ method: 'GET', url: '/api/v1/advanced/scout', headers })).json().scout;
      assert.equal((await scout()).solveRun, null, 'anon stripped');
      assert.equal((await scout(bearer('viewer-token-123456'))).solveRun, null, 'viewer stripped');
      assert.equal((await scout(bearer('operator-token-1234'))).solveRun.id, 'run-1', 'named operator sees run');

      // Named-operator session cookie also resolves on public reads,
      // a forged logout cannot revoke it, a real logout does (VY-009).
      const login = await app.inject({ method: 'POST', url: '/api/v1/auth/session', payload: { token: 'operator-token-1234' } });
      assert.equal(login.statusCode, 200);
      const cookie = String(login.headers['set-cookie']).split(';')[0];
      assert.equal(await growth({ cookie }), true, 'v2 cookie');
      const forged = `vyntheryx_operator=v2.${'A'.repeat(43)}.${Date.now() + 60_000}.operator.bob.${'B'.repeat(43)}`;
      await app.inject({ method: 'DELETE', url: '/api/v1/auth/session', headers: { cookie: forged } });
      assert.equal(await growth({ cookie }), true, 'forged logout revokes nothing');
      await app.inject({ method: 'DELETE', url: '/api/v1/auth/session', headers: { cookie } });
      assert.equal(await growth({ cookie }), false, 'real logout revokes');

      // VY-017: plan is labelled plan-only; run actually executes,
      // operator-only, allowlist enforced.
      const plan = await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/plan',
        headers: bearer('operator-token-1234'), payload: { command: 'node', args: ['hello.mjs'] },
      });
      assert.equal(plan.json().executed, false);
      assert.equal(plan.json().mode, 'plan-only');

      const run = await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/run',
        headers: bearer('operator-token-1234'),
        payload: { command: 'node', args: ['hello.mjs'], cwd: '.', timeoutMs: 10_000 },
      });
      assert.equal(run.statusCode, 200, run.body);
      assert.equal(run.json().executed, true);
      assert.equal(run.json().result.ok, true, run.body);
      assert.match(run.json().result.stdoutTail, /hello-sandbox/);

      const denied = await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/run',
        headers: bearer('operator-token-1234'), payload: { command: 'rm', args: ['-rf', '/'] },
      });
      assert.equal(denied.json().result.ok, false, 'non-allowlisted command not executed');
      const escape = await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/run',
        headers: bearer('operator-token-1234'),
        payload: { command: 'node', args: ['hello.mjs'], cwd: '..' },
      });
      assert.equal(escape.json().result.ok, false, 'cwd outside repo rejected');
      assert.equal((await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/run',
        headers: bearer('viewer-token-123456'), payload: { command: 'node', args: ['hello.mjs'] },
      })).statusCode, 403, 'viewer cannot execute');
      assert.equal((await app.inject({
        method: 'POST', url: '/api/v1/advanced/sandbox/run',
        payload: { command: 'node', args: ['hello.mjs'] },
      })).statusCode, 401, 'anon cannot execute');
    } finally {
      await app.close();
    }
  });
});
