import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AppRepoPublisher,
  appRepoConfigFromEnv,
  VYNTHERYX_APP_REPO_MARKER,
} from '../src/engine/app-repo-publisher.js';

type Call = { method: string; url: string; body?: Record<string, unknown> };

function jsonResponse(status: number, body: unknown, headers = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const readme = [
  '# Demo',
  '- `README.md`',
  '- `LICENSE`',
  '- `src/app.py`',
  '- `tests/test_app.py`',
  '```bash',
  'git clone https://github.com/Gowthamkumar09/demo-app.git',
  'python --version # zero external pip packages',
  '```',
  '## Usage Examples',
  '```bash',
  'python -m src.app',
  '```',
  'Expected output: hi',
  '```bash',
  'python -m unittest discover -s tests -v',
  '```',
  'MIT License — see LICENSE.',
  '',
].join('\n');
const files = [
  { path: 'README.md', content: readme },
  { path: 'LICENSE', content: 'MIT License\n' },
  { path: 'src/app.py', content: 'def hi():\n    return "hi"\n' },
  {
    path: 'tests/test_app.py',
    content:
      'import unittest\nfrom src.app import hi\nclass T(unittest.TestCase):\n    def test_a(self): self.assertEqual(hi(), "hi")\n    def test_b(self): self.assertTrue(hi())\n    def test_c(self): self.assertIn("h", hi())\n',
  },
];
const input = {
  owner: 'Gowthamkumar09',
  slug: 'demo-app',
  description: 'Demo app',
  topics: ['Python'],
  files,
};
const enabled = { enabled: true, pat: 'github_pat_testsecret123456', owner: '', requireApproval: false };

test('config is opt-in and reads PAT from env', () => {
  assert.equal(appRepoConfigFromEnv({}).enabled, false);
  const cfg = appRepoConfigFromEnv({
    VYNTHERYX_CREATE_APP_REPOS: '1',
    VYNTHERYX_GITHUB_PAT: 'x',
  });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.pat, 'x');
});

test('disabled or missing PAT skips without any API call', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    return jsonResponse(200, {});
  }) as typeof fetch;
  const off = await new AppRepoPublisher(
    { enabled: false, pat: 'x', owner: '' },
    { fetchFn },
  ).publish(input);
  assert.equal(off.status, 'skipped');
  assert.match(off.reason, /repo creation skipped: VYNTHERYX_CREATE_APP_REPOS/);
  const noPat = await new AppRepoPublisher(
    { enabled: true, pat: '', owner: '' },
    { fetchFn },
  ).publish(input);
  assert.equal(noPat.status, 'skipped');
  assert.match(noPat.reason, /VYNTHERYX_GITHUB_PAT is not set/);
  assert.equal(calls, 0);
});

test('invalid slug is rejected before any API call', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    return jsonResponse(200, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish({
    ...input,
    slug: '../evil',
  });
  assert.equal(res.status, 'skipped');
  assert.equal(calls, 0);
});

test('creates public repo (auto_init false) and pushes files', async () => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({
      method,
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (method === 'GET' && url.includes('/user/repos?')) return jsonResponse(200, []);
    if (method === 'GET') return jsonResponse(404, { message: 'Not Found' });
    if (url.endsWith('/user/repos')) {
      return jsonResponse(201, {
        html_url: 'https://github.com/Gowthamkumar09/demo-app',
      });
    }
    return jsonResponse(201, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish(input);
  assert.equal(res.status, 'published');
  assert.equal(res.repoUrl, 'https://github.com/Gowthamkumar09/demo-app');
  const create = calls.find((c) => c.url.endsWith('/user/repos'));
  assert.equal(create?.body?.auto_init, false);
  assert.equal(create?.body?.private, false);
  assert.match(String(create?.body?.description), new RegExp(VYNTHERYX_APP_REPO_MARKER));
  const puts = calls.filter(
    (c) => c.method === 'PUT' && c.url.includes('/contents/'),
  );
  assert.equal(puts.length, files.length);
  assert.equal(
    Buffer.from(String(puts[0].body?.content), 'base64').toString(),
    readme,
  );
  assert.ok(calls.some((c) => c.url.endsWith('/topics')));
});

test('existing non-VYNTHERYX repo is left untouched', async () => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url });
    if (url.includes('/user/repos?')) {
      return jsonResponse(200, [
        { name: 'demo-app', owner: { login: 'Gowthamkumar09' } },
      ]);
    }
    return jsonResponse(200, {
      html_url: 'https://github.com/Gowthamkumar09/demo-app',
      description: 'someone elses project',
      topics: [],
    });
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish(input);
  assert.equal(res.status, 'skipped');
  assert.match(res.reason, /not created by VYNTHERYX/);
  assert.equal(calls.length, 2); // repo list (dedupe) + exact repo check
});

test('existing VYNTHERYX repo is updated, unchanged files skipped', async () => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    if (method === 'GET' && url.includes('/user/repos?')) {
      return jsonResponse(200, [
        { name: 'demo-app', owner: { login: 'Gowthamkumar09' } },
      ]);
    }
    if (url.endsWith('/repos/Gowthamkumar09/demo-app') && method === 'GET') {
      return jsonResponse(200, {
        html_url: 'https://github.com/Gowthamkumar09/demo-app',
        description: `Demo — ${VYNTHERYX_APP_REPO_MARKER}`,
        topics: ['vyntheryx-generated'],
      });
    }
    if (method === 'GET' && url.includes('/contents/README.md')) {
      return jsonResponse(200, {
        sha: 'abc',
        content: Buffer.from(readme).toString('base64'),
      });
    }
    if (method === 'GET') return jsonResponse(404, { message: 'Not Found' });
    return jsonResponse(200, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish(input);
  assert.equal(res.status, 'updated');
  const puts = calls.filter(
    (c) => c.method === 'PUT' && c.url.includes('/contents/'),
  );
  assert.equal(puts.length, files.length - 1);
  assert.ok(puts.some((c) => c.url.includes('src/app.py')));
});

test('API failure falls back to skipped and never leaks the PAT', async () => {
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET' && url.includes('/user/repos?')) {
      return jsonResponse(200, []);
    }
    if ((init?.method ?? 'GET') === 'GET') {
      return jsonResponse(404, { message: 'Not Found' });
    }
    return jsonResponse(422, {
      message: `Validation failed for ${enabled.pat}`,
    });
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish(input);
  assert.equal(res.status, 'skipped');
  assert.match(res.reason, /repo creation skipped/);
  assert.ok(!res.reason.includes(enabled.pat));
});

test('rate limit is retried with backoff', async () => {
  let attempts = 0;
  const sleeps: number[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET' && attempts++ === 0) {
      return jsonResponse(
        429,
        { message: 'rate limit' },
        { 'retry-after': '1' },
      );
    }
    if (method === 'GET' && url.includes('/user/repos?')) return jsonResponse(200, []);
    if (method === 'GET' && url.includes('/user/repos?')) return jsonResponse(200, []);
    if (method === 'GET') return jsonResponse(404, { message: 'Not Found' });
    if (url.endsWith('/user/repos')) {
      return jsonResponse(201, {
        html_url: 'https://github.com/Gowthamkumar09/demo-app',
      });
    }
    return jsonResponse(201, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, {
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  }).publish(input);
  assert.equal(res.status, 'published');
  assert.deepEqual(sleeps, [1000]);
});

test('duplicate of an archived repo is skipped, nothing created', async () => {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    if (method === 'GET' && url.includes('/user/repos?')) {
      return jsonResponse(200, [
        {
          name: 'solo-self-supervised-on-policy-rl',
          archived: true,
          owner: { login: 'Gowthamkumar09' },
        },
        { name: 'solo-sdk', owner: { login: 'Gowthamkumar09' } },
      ]);
    }
    return jsonResponse(201, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish({
    ...input,
    slug: 'solo-self-supervised-onpolicy-rl',
  });
  assert.equal(res.status, 'skipped');
  assert.match(res.reason, /duplicate-skipped/);
  assert.match(res.reason, /solo-self-supervised-on-policy-rl/);
  assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
});

test('quality gate holds a weak app before any API call', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    return jsonResponse(200, {});
  }) as typeof fetch;
  const res = await new AppRepoPublisher(enabled, { fetchFn }).publish({
    ...input,
    slug: 'weak-app',
    files: [
      { path: 'README.md', content: '# Weak\nMIT License\n' },
      { path: 'src/app.py', content: 'print("x")\n' },
    ],
  });
  assert.equal(res.status, 'skipped');
  assert.match(res.reason, /quality-gate-held/);
  assert.match(res.reason, /LICENSE/);
  assert.equal(calls, 0);
});
