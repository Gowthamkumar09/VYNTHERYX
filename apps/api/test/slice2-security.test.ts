import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { verifyNodeApplication } from '../src/engine/app-factory.js';
import {
  AppRepoPublisher,
  appRepoConfigFromEnv,
} from '../src/engine/app-repo-publisher.js';
import {
  OperatorSessionStore,
  RateLimiter,
} from '../src/security/auth-hardening.js';
import { buildChildEnv } from '../src/security/child-env.js';
import {
  fetchPublicUrl,
  readResponseTextCapped,
} from '../src/security/ssrf.js';

const CANARY = 'canary-secret-do-not-leak-12345';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-slice2-'));
const emptyProviders = {
  groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

describe('slice2: child env allowlist (secrets inheritance P0)', () => {
  it('buildChildEnv drops secrets and NODE_OPTIONS, keeps toolchain vars', () => {
    const env = buildChildEnv(
      { PORT: '4410' },
      {
        PATH: '/usr/bin', HOME: '/home/x', LANG: 'en_US.UTF-8',
        GROQ_API_KEY: CANARY, GITHUB_TOKEN: CANARY,
        VYNTHERYX_API_TOKEN: CANARY, NODE_OPTIONS: '--require /evil.js',
        NODE_TEST_CONTEXT: 'child', RENDER_DEPLOY_HOOK_URL: CANARY,
      },
    );
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.PORT, '4410');
    for (const k of ['GROQ_API_KEY', 'GITHUB_TOKEN', 'VYNTHERYX_API_TOKEN',
      'NODE_OPTIONS', 'NODE_TEST_CONTEXT', 'RENDER_DEPLOY_HOOK_URL']) {
      assert.equal(env[k], undefined, k);
    }
    assert.ok(!JSON.stringify(env).includes(CANARY));
  });

  it('generated-app verify tests cannot see a canary host secret', async () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(path.join(root, 'server.mjs'), 'export const x = 1;\n');
    // The generated test itself fails if the canary leaked into its env.
    fs.writeFileSync(
      path.join(root, 'test', 'env.test.mjs'),
      `import test from 'node:test';
       import assert from 'node:assert/strict';
       test('no host secrets in env', () => {
         assert.equal(process.env.VYNTHERYX_CANARY_SECRET, undefined);
         assert.equal(process.env.GROQ_API_KEY, undefined);
         assert.ok(process.env.PATH);
       });\n`,
    );
    process.env.VYNTHERYX_CANARY_SECRET = CANARY;
    process.env.GROQ_API_KEY = CANARY;
    try {
      const res = await verifyNodeApplication(root);
      assert.equal(res.testOk, true, res.testLog);
      assert.ok(!res.testLog.includes(CANARY));
    } finally {
      delete process.env.VYNTHERYX_CANARY_SECRET;
      delete process.env.GROQ_API_KEY;
    }
  });

  it('no spawn site in api src spreads process.env', () => {
    const srcDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)), '../src',
    );
    const walk = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const file of walk(srcDir).filter((f) => f.endsWith('.ts'))) {
      const text = fs.readFileSync(file, 'utf8');
      if (file.endsWith('child-env.ts')) continue; // documents the old bug
      assert.ok(!text.includes('...process.env'), file);
    }
  });
});

describe('slice2: operator session + rate limits', () => {
  it('session is signed/expiring/revocable/stateless, never the raw token', () => {
    const store = new OperatorSessionStore(60_000);
    const cookie = store.create('operator-token', 1_000);
    assert.ok(!cookie.includes('operator-token'));
    assert.equal(store.verify(cookie, 'operator-token', 2_000), true);
    assert.equal(store.verify(cookie, 'wrong-token', 2_000), false);
    assert.equal(store.verify(cookie, 'operator-token', 61_001), false, 'expired');
    assert.equal(store.verify('operator-token', 'operator-token', 2_000), false, 'raw token cookie rejected');
    const tampered = cookie.slice(0, -2) + 'xx';
    assert.equal(store.verify(tampered, 'operator-token', 2_000), false);
    // A new login (another device) does not kill the previous session,
    // and a fresh store (host restart) still verifies both.
    const cookie2 = store.create('operator-token', 3_000);
    assert.equal(store.verify(cookie, 'operator-token', 4_000), true, 'previous session kept');
    assert.equal(new OperatorSessionStore(60_000).verify(cookie, 'operator-token', 4_000), true, 'survives restart');
    assert.equal(store.verify(cookie2, 'operator-token', 4_000), true);
    store.revoke(cookie2);
    assert.equal(store.verify(cookie2, 'operator-token', 4_000), false, 'revoked');
  });

  it('rate limiter blocks after limit with retry-after', () => {
    const limiter = new RateLimiter(3, 60_000);
    assert.equal(limiter.hit('ip', 0), 0);
    assert.equal(limiter.hit('ip', 0), 0);
    assert.equal(limiter.hit('ip', 0), 0);
    assert.ok(limiter.hit('ip', 0) > 0);
    assert.ok(limiter.retryAfter('ip', 0) > 0);
    assert.equal(limiter.hit('other', 0), 0);
    assert.equal(limiter.hit('ip', 61_000), 0, 'window resets');
  });

  it('app: cookie session, logout revoke, persistent cookie, headers, encoded 401', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:', reportsDir: tmp(), apiToken: 'test-operator-token',
        isProduction: true, nodeEnv: 'production', envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
      assert.equal(health.statusCode, 200);
      assert.match(String(health.headers['strict-transport-security']), /max-age=31536000/);
      assert.match(String(health.headers['permissions-policy']), /camera=\(\)/);

      // Encoded paths must not slip past the auth hook.
      const encoded = await app.inject({ method: 'GET', url: '/api/v1/%70roviders' });
      assert.equal(encoded.statusCode, 401);
      const unauth = await app.inject({ method: 'GET', url: '/api/v1/providers' });
      assert.equal(unauth.statusCode, 401);

      const login = await app.inject({
        method: 'POST', url: '/api/v1/auth/session',
        payload: { token: 'test-operator-token' },
      });
      assert.equal(login.statusCode, 200);
      const cookie = String(login.headers['set-cookie']).split(';')[0];
      assert.ok(!cookie.includes('test-operator-token'), 'cookie is not the raw token');
      assert.match(String(login.headers['set-cookie']), /Max-Age=2592000/, '30-day cookie');
      assert.match(String(login.headers['set-cookie']), /HttpOnly/);
      assert.match(String(login.headers['set-cookie']), /SameSite=Strict/);
      assert.match(String(login.headers['set-cookie']), /Path=\//);
      assert.match(String(login.headers['set-cookie']), /Secure/);
      assert.match(String(login.headers['set-cookie']), /Expires=/);
      const ok = await app.inject({
        method: 'GET', url: '/api/v1/providers', headers: { cookie },
      });
      assert.equal(ok.statusCode, 200);

      // Second login (another device) keeps the first cookie valid.
      const login2 = await app.inject({
        method: 'POST', url: '/api/v1/auth/session',
        payload: { token: 'test-operator-token' },
      });
      const cookie2 = String(login2.headers['set-cookie']).split(';')[0];
      const stale = await app.inject({
        method: 'GET', url: '/api/v1/providers', headers: { cookie },
      });
      assert.equal(stale.statusCode, 200, 'first session still valid');

      // Logout revokes server-side.
      await app.inject({
        method: 'DELETE', url: '/api/v1/auth/session', headers: { cookie: cookie2 },
      });
      const afterLogout = await app.inject({
        method: 'GET', url: '/api/v1/providers', headers: { cookie: cookie2 },
      });
      assert.equal(afterLogout.statusCode, 401, 'revoked cookie rejected');
    } finally {
      await app.close();
    }
  });

  it('app: failed logins are rate-limited (429 after 10)', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:', reportsDir: tmp(), apiToken: 'test-operator-token',
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      let last = 0;
      for (let i = 0; i < 11; i++) {
        const res = await app.inject({
          method: 'POST', url: '/api/v1/auth/session', payload: { token: 'wrong' },
        });
        last = res.statusCode;
        if (i < 10) assert.equal(last, 401, `attempt ${i + 1}`);
      }
      assert.equal(last, 429);
    } finally {
      await app.close();
    }
  });
});

describe('slice2: SSRF residuals', () => {
  it('streaming body cap cancels instead of buffering unbounded', async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(4096).fill(97));
        if (pulls > 1000) controller.close();
      },
    });
    const res = new Response(stream, { status: 200 });
    const out = await readResponseTextCapped(res, 8192);
    assert.equal(out.truncated, true);
    assert.equal(out.bytesRead, 8192);
    assert.equal(out.text.length, 8192);
    assert.ok(pulls < 100, `reader cancelled early, pulls=${pulls}`);
  });

  it('webhook-style fetch refuses redirect to loopback and private DNS', async () => {
    let fetches = 0;
    await assert.rejects(
      fetchPublicUrl('https://hooks.example/deploy', { method: 'POST' }, {
        resolve: async () => [{ address: '93.184.216.34' }],
        fetchFn: (async () => {
          fetches++;
          return new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          });
        }) as typeof fetch,
      }),
      /private or loopback/,
    );
    assert.equal(fetches, 1);
    await assert.rejects(
      fetchPublicUrl('https://hooks.example/deploy', { method: 'POST' }, {
        resolve: async () => [{ address: '10.0.0.5' }],
        fetchFn: (async () => new Response('{}')) as typeof fetch,
      }),
      /private or reserved/,
    );
  });
});

describe('slice2: publisher approval default-on', () => {
  it('unset env = approval required; explicit 0 opts out', () => {
    assert.equal(appRepoConfigFromEnv({}).requireApproval, true);
    assert.equal(
      appRepoConfigFromEnv({ VYNTHERYX_PUBLISH_REQUIRE_APPROVAL: '0' }).requireApproval,
      false,
    );
    assert.equal(
      appRepoConfigFromEnv({ VYNTHERYX_PUBLISH_REQUIRE_APPROVAL: '1' }).requireApproval,
      true,
    );
  });

  it('config omitting the flag still requires approval, zero API calls', async () => {
    let calls = 0;
    const res = await new AppRepoPublisher(
      { enabled: true, pat: 'x', owner: '' },
      { fetchFn: (async () => { calls++; return new Response('{}'); }) as typeof fetch },
    ).publish({
      owner: 'Gowthamkumar09', slug: 'demo-app',
      files: [{ path: 'README.md', content: '# demo' }],
    });
    assert.equal(res.status, 'skipped');
    assert.match(res.reason, /operator approval required/);
    assert.equal(calls, 0);
  });
});
