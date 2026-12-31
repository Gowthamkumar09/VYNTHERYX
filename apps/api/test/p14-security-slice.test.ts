import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import { AppRunner } from '../src/engine/app-runner.js';
import {
  buildPinnedRequestOptions,
  fetchPublicUrl,
  pinnedRequest,
  readResponseTextCapped,
  type ValidatedAddress,
} from '../src/security/ssrf.js';

/* ------------------------------------------------------------------ */
/* AppRunner: atomic port reservation, dedupe, limit, stopAll          */
/* ------------------------------------------------------------------ */

const HEALTHY = `
import http from 'node:http';
import fs from 'node:fs';
fs.appendFileSync(new URL('./starts.txt', import.meta.url), 'start\\n');
http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

const DELAYED = `
import http from 'node:http';
setTimeout(() => {
  http.createServer((req, res) => { res.writeHead(200); res.end('ok'); })
    .listen(Number(process.env.PORT), '127.0.0.1');
}, 1200);
`;

const EXITS = `process.exit(1);\n`;

const IGNORES_SIGTERM = `
import http from 'node:http';
import fs from 'node:fs';
process.on('SIGTERM', () => {});
fs.writeFileSync(new URL('./pid.txt', import.meta.url), String(process.pid));
http.createServer((req, res) => { res.writeHead(200); res.end('ok'); })
  .listen(Number(process.env.PORT), '127.0.0.1');
`;

interface FakeApp {
  id: string;
  workspaceId: string;
  rootPath: string;
  deploymentStatus: string;
  previewPort: number | null;
  previewUrl: string | null;
}

function makeRunner(deps?: ConstructorParameters<typeof AppRunner>[1]) {
  const apps = new Map<string, FakeApp>();
  const store = {
    getApplication: (id: string) => apps.get(id) ?? null,
    updateApplication: (id: string, patch: Partial<FakeApp>) => {
      const app = apps.get(id);
      if (!app) return null;
      Object.assign(app, patch);
      return { ...app };
    },
    appendExecutionEvent: () => undefined,
    getWorkspaceSettings: () => ({ deployWebhookUrl: null }),
  };
  const runner = new AppRunner(
    store as unknown as ConstructorParameters<typeof AppRunner>[0],
    deps,
  );
  const addApp = (id: string, serverCode: string): FakeApp => {
    const rootPath = fs.mkdtempSync(path.join(os.tmpdir(), `vyn-p14-${id}-`));
    fs.writeFileSync(path.join(rootPath, 'server.mjs'), serverCode);
    const app: FakeApp = {
      id, workspaceId: 'ws-1', rootPath,
      deploymentStatus: 'not_deployed', previewPort: null, previewUrl: null,
    };
    apps.set(id, app);
    return app;
  };
  return { runner, apps, addApp };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('p14: AppRunner atomic preview reservation', () => {
  it('concurrent starts of different apps get distinct ports, all healthy', async () => {
    const { runner, addApp } = makeRunner();
    addApp('a', HEALTHY); addApp('b', HEALTHY); addApp('c', HEALTHY);
    try {
      const [a, b, c] = await Promise.all([
        runner.startApp('a'), runner.startApp('b'), runner.startApp('c'),
      ]);
      const ports = [a.previewPort, b.previewPort, c.previewPort];
      assert.equal(new Set(ports).size, 3, `distinct ports, got ${ports}`);
      for (const port of ports) {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        assert.equal(res.ok, true);
        await res.body?.cancel();
      }
    } finally {
      runner.stopAll();
    }
  });

  it('concurrent starts of the same app are deduped to one process', async () => {
    const { runner, addApp } = makeRunner();
    const app = addApp('solo', DELAYED);
    try {
      const results = await Promise.all([
        runner.startApp('solo'), runner.startApp('solo'), runner.startApp('solo'),
      ]);
      assert.equal(new Set(results.map((r) => r.previewPort)).size, 1);
      // Already running: a later start joins the running preview.
      const again = await runner.startApp('solo');
      assert.equal(again.previewPort, results[0].previewPort);
      void app;
    } finally {
      runner.stopAll();
    }
  });

  it('same-app dedupe spawns exactly once (healthy app start counter)', async () => {
    const { runner, addApp } = makeRunner();
    const app = addApp('once', HEALTHY);
    try {
      await Promise.all([runner.startApp('once'), runner.startApp('once')]);
      const starts = fs.readFileSync(path.join(app.rootPath, 'starts.txt'), 'utf8')
        .trim().split('\n');
      assert.equal(starts.length, 1);
    } finally {
      runner.stopAll();
    }
  });

  it('pending launches count toward the 3-preview limit', async () => {
    const { runner, addApp } = makeRunner();
    addApp('p1', DELAYED); addApp('p2', DELAYED);
    addApp('p3', DELAYED); addApp('p4', HEALTHY);
    try {
      // None of these has finished starting (1.2s listen delay), yet
      // the 4th distinct app must already be refused.
      const pending = [runner.startApp('p1'), runner.startApp('p2'), runner.startApp('p3')];
      await assert.rejects(runner.startApp('p4'), /Preview limit reached/);
      // Same-app call while pending joins instead of hitting the limit.
      const joined = runner.startApp('p1');
      const started = await Promise.all(pending);
      assert.equal((await joined).previewPort, started[0].previewPort);
      assert.equal(new Set(started.map((s) => s.previewPort)).size, 3);
      // Limit still enforced once running.
      await assert.rejects(runner.startApp('p4'), /Preview limit reached/);
      // Stopping one frees a slot.
      await runner.stopApp('p2');
      const fourth = await runner.startApp('p4');
      assert.ok(fourth.previewPort);
    } finally {
      runner.stopAll();
    }
  });

  it('failed launch releases its port and limit slot', async () => {
    const { runner, addApp } = makeRunner();
    addApp('bad', EXITS);
    addApp('g1', HEALTHY); addApp('g2', HEALTHY); addApp('g3', HEALTHY);
    try {
      await assert.rejects(runner.startApp('bad'), /health check/);
      const started = await Promise.all([
        runner.startApp('g1'), runner.startApp('g2'), runner.startApp('g3'),
      ]);
      assert.equal(new Set(started.map((s) => s.previewPort)).size, 3);
    } finally {
      runner.stopAll();
    }
  });

  it('stop during pending launch cancels it and frees the slot', async () => {
    const { runner, addApp } = makeRunner();
    addApp('slow', DELAYED);
    try {
      const starting = runner.startApp('slow');
      const rejection = assert.rejects(starting, /cancelled/);
      await runner.stopApp('slow');
      await rejection;
      // Slot/port freed: a fresh start succeeds.
      const restarted = await runner.startApp('slow');
      assert.ok(restarted.previewPort);
    } finally {
      runner.stopAll();
    }
  });

  it('stopAll SIGKILL-escalates a SIGTERM-ignoring preview and clears expiry', async () => {
    const { runner, apps, addApp } = makeRunner({
      killEscalationMs: 300,
      previewExpiryMs: 500,
    });
    const app = addApp('stubborn', IGNORES_SIGTERM);
    const started = await runner.startApp('stubborn');
    assert.ok(started.previewPort);
    const pid = Number(fs.readFileSync(path.join(app.rootPath, 'pid.txt'), 'utf8'));
    assert.ok(pid > 0);
    runner.stopAll();
    // SIGTERM is ignored by the app, so death proves SIGKILL escalation
    // (killTree on the process group), not the first signal.
    const deadline = Date.now() + 5000;
    let dead = false;
    while (Date.now() < deadline) {
      try { process.kill(pid, 0); } catch { dead = true; break; }
      await sleep(100);
    }
    assert.equal(dead, true, 'SIGTERM-ignoring preview was SIGKILLed by stopAll');
    // Expiry timer was cleared: past the 500ms cap, stopApp-via-expiry
    // never fired to flip the status.
    await sleep(700);
    assert.equal(apps.get('stubborn')?.deploymentStatus, 'running_local');
  });
});

/* ------------------------------------------------------------------ */
/* SSRF: pinned-address connection, rebinding, redirects               */
/* ------------------------------------------------------------------ */

describe('p14: fetchPublicUrl DNS pinning', () => {
  it('rebinding: resolver answering public then private is only asked once', async () => {
    let resolveCalls = 0;
    const seen: ValidatedAddress[][] = [];
    const { res } = await fetchPublicUrl('https://rebind.example/x', {}, {
      resolve: async () => {
        resolveCalls++;
        // Classic rebinding: first answer public, any re-resolution private.
        return resolveCalls === 1
          ? [{ address: '93.184.216.34' }]
          : [{ address: '127.0.0.1' }];
      },
      requestFn: async (_url, _init, addresses) => {
        seen.push(addresses);
        return new Response('ok', { status: 200 });
      },
    });
    assert.equal(res.status, 200);
    assert.equal(resolveCalls, 1, 'no second lookup exists to rebind');
    assert.deepEqual(seen, [[{ address: '93.184.216.34', family: 4 }]]);
  });

  it('mixed public+private DNS answer is refused before any request', async () => {
    let requests = 0;
    await assert.rejects(
      fetchPublicUrl('https://mixed.example/', {}, {
        resolve: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }],
        requestFn: async () => { requests++; return new Response('ok'); },
      }),
      /private or reserved/,
    );
    assert.equal(requests, 0);
  });

  it('redirect hop is revalidated and repinned; redirect to private refused', async () => {
    const hops: Array<{ host: string; addresses: ValidatedAddress[] }> = [];
    await assert.rejects(
      fetchPublicUrl('https://hooks.example/deploy', { method: 'POST', body: '{}' }, {
        resolve: async (host) => host === 'hooks.example'
          ? [{ address: '93.184.216.34' }]
          : [{ address: '169.254.169.254' }],
        requestFn: async (url, _init, addresses) => {
          hops.push({ host: url.hostname, addresses });
          return new Response(null, {
            status: 302,
            headers: { location: 'https://evil.example/latest/meta-data/' },
          });
        },
      }),
      /private or reserved/,
    );
    assert.equal(hops.length, 1, 'private redirect target never dialled');
    assert.deepEqual(hops[0].addresses, [{ address: '93.184.216.34', family: 4 }]);
  });

  it('redirect to a public host repins to that host; 302 POST becomes GET, 307 preserves', async () => {
    const calls: Array<{ host: string; method: string; body: unknown; auth: string | null }> = [];
    const resolve = async (host: string) => host === 'one.example'
      ? [{ address: '93.184.216.34' }]
      : [{ address: '93.184.216.35' }];
    const requestFn = async (url: URL, init: RequestInit, addresses: ValidatedAddress[]) => {
      calls.push({
        host: url.hostname,
        method: init.method ?? 'GET',
        body: init.body,
        auth: new Headers(init.headers).get('authorization'),
      });
      assert.equal(addresses.length, 1);
      if (url.hostname === 'one.example') {
        return new Response(null, {
          status: 302, headers: { location: 'https://two.example/final' },
        });
      }
      return new Response('done', { status: 200 });
    };
    const { res, url } = await fetchPublicUrl('https://one.example/start', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret', 'Content-Type': 'application/json' },
      body: '{"a":1}',
    }, { resolve, requestFn });
    assert.equal(res.status, 200);
    assert.equal(url.hostname, 'two.example');
    assert.equal(calls[1].method, 'GET');
    assert.equal(calls[1].body, undefined);
    assert.equal(calls[1].auth, null, 'cross-origin redirect strips Authorization');

    calls.length = 0;
    await fetchPublicUrl('https://one.example/start', {
      method: 'POST', body: '{"a":1}',
    }, {
      resolve,
      requestFn: async (u, init, addresses) => {
        calls.push({
          host: u.hostname, method: init.method ?? 'GET', body: init.body, auth: null,
        });
        void addresses;
        return u.hostname === 'one.example'
          ? new Response(null, { status: 307, headers: { location: 'https://two.example/f' } })
          : new Response('done', { status: 200 });
      },
    });
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].body, '{"a":1}');
  });

  it('pinned options keep hostname for Host/TLS SNI and lookup only returns validated', async () => {
    const addresses: ValidatedAddress[] = [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ];
    const options = buildPinnedRequestOptions(
      new URL('https://rebind.example:8443/path?q=1'),
      addresses,
      { method: 'POST', headers: { Host: 'attacker.example' } },
    );
    assert.equal(options.hostname, 'rebind.example');
    assert.equal(options.servername, 'rebind.example', 'TLS SNI/cert name preserved');
    assert.equal(options.port, 8443);
    assert.equal(options.path, '/path?q=1');
    assert.equal(options.agent, false, 'no pooled-socket reuse across pins');
    const headers = options.headers as Record<string, string>;
    assert.equal(headers.host, undefined, 'caller Host header cannot override verified name');

    const lookup = options.lookup!;
    const all = await new Promise<ValidatedAddress[]>((resolvePromise, reject) => {
      lookup('anything.example', { all: true }, (err, addrs) => {
        if (err) reject(err);
        else resolvePromise(addrs as ValidatedAddress[]);
      });
    });
    assert.deepEqual(all, addresses);
    const single = await new Promise<{ address: string; family: number }>(
      (resolvePromise, reject) => {
        lookup('anything.example', {}, (err, address, family) => {
          if (err) reject(err);
          else resolvePromise({ address: address as string, family: family ?? 0 });
        });
      },
    );
    assert.deepEqual(single, { address: '93.184.216.34', family: 4 });
  });

  it('real pinned socket dials the validated IP while Host keeps the name', async () => {
    let seenHost: string | undefined;
    let seenBody = '';
    let seenMethod: string | undefined;
    const server = http.createServer((req, res) => {
      seenHost = req.headers.host;
      seenMethod = req.method;
      req.on('data', (c) => { seenBody += c; });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('pinned-ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as { port: number }).port;
      // pinned.example does not resolve in real DNS; only the pinned
      // lookup can make this connect, and only to 127.0.0.1.
      const res = await pinnedRequest(
        new URL(`http://pinned.example:${port}/echo?q=1`),
        [{ address: '127.0.0.1', family: 4 }],
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Test': '1' },
          body: JSON.stringify({ hello: 'world' }),
        },
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'pinned-ok');
      assert.equal(seenHost, `pinned.example:${port}`);
      assert.equal(seenMethod, 'POST');
      assert.equal(seenBody, JSON.stringify({ hello: 'world' }));
    } finally {
      server.close();
    }
  });

  it('pinned path decodes gzip, streams under the cap, and honours abort', async () => {
    const payload = 'x'.repeat(100_000);
    const server = http.createServer((req, res) => {
      if (req.url === '/gzip') {
        res.writeHead(200, { 'content-encoding': 'gzip' });
        res.end(zlib.gzipSync(payload));
      } else if (req.url === '/slow') {
        setTimeout(() => { res.writeHead(200); res.end('late'); }, 5000).unref();
      } else {
        res.writeHead(200);
        res.end(payload);
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as { port: number }).port;
      const pin: ValidatedAddress[] = [{ address: '127.0.0.1', family: 4 }];

      const gz = await pinnedRequest(
        new URL(`http://pinned.example:${port}/gzip`), pin, {},
      );
      assert.equal(gz.headers.get('content-encoding'), null);
      assert.equal((await gz.text()).length, payload.length);

      const big = await pinnedRequest(
        new URL(`http://pinned.example:${port}/big`), pin, {},
      );
      const capped = await readResponseTextCapped(big, 8192);
      assert.equal(capped.truncated, true);
      assert.equal(capped.bytesRead, 8192);

      await assert.rejects(
        pinnedRequest(new URL(`http://pinned.example:${port}/slow`), pin, {
          signal: AbortSignal.timeout(150),
        }),
      );
    } finally {
      server.closeAllConnections?.();
      server.close();
    }
  });
});
