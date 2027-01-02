import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  assertPublicWebUrl,
  buildPinnedRequestOptions,
  fetchPublicUrl,
  isBlockedIpAddress,
  isPrivateHost,
  pinnedRequest,
} from '../ssrf.mjs';

test('VY-001: hex/expanded/mixed-case IPv4-mapped IPv6 judged by embedded IPv4', () => {
  for (const ip of [
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:7f00:0001',
    '::FFFF:7F00:0001', '0:0:0:0:0:ffff:7f00:1',
    '0:0:0:0:0:FFFF:7F00:0001', '[::ffff:7f00:1]',
    '::ffff:a00:1', // 10.0.0.1
    '::ffff:c0a8:101', // 192.168.1.1
    '::ffff:a9fe:a9fe', // 169.254.169.254
    '::7f00:1', // IPv4-compatible spelling of 127.0.0.1
    '::1', '::',
  ]) {
    assert.equal(isBlockedIpAddress(ip), true, ip);
    assert.equal(isPrivateHost(ip), true, ip);
  }
  for (const ip of [
    '::ffff:808:808', // 8.8.8.8 mapped is public
    '::ffff:5db8:d822', // 93.184.216.34 mapped is public
    '2606:2800:220:1:248:1893:25c8:1946',
    '8.8.8.8',
  ]) {
    assert.equal(isBlockedIpAddress(ip), false, ip);
  }
});

test('VY-001: hex-mapped URL host and DNS answer are refused before fetch', async () => {
  await assert.rejects(
    () => assertPublicWebUrl('http://[::ffff:7f00:1]/health'),
    /Blocked private/,
  );
  let requests = 0;
  await assert.rejects(
    () => fetchPublicUrl('https://mapped.example/', {}, {
      resolve: async () => [{ address: '::ffff:7f00:1' }],
      requestFn: async () => { requests++; return new Response('ok'); },
    }),
    /private or reserved/,
  );
  assert.equal(requests, 0);
});

test('VY-004/005: rebinding — public first answer, private second never asked or dialled', async () => {
  let resolveCalls = 0;
  const dialled = [];
  const { res } = await fetchPublicUrl('https://rebind.example/x', {}, {
    resolve: async () => {
      resolveCalls++;
      // Classic rebinding: first answer public, any re-resolution private.
      return resolveCalls === 1
        ? [{ address: '93.184.216.34' }]
        : [{ address: '127.0.0.1' }];
    },
    requestFn: async (url, init, addresses) => {
      dialled.push(addresses);
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(res.status, 200);
  assert.equal(resolveCalls, 1, 'no second lookup exists to rebind');
  assert.deepEqual(dialled, [[{ address: '93.184.216.34', family: 4 }]]);
});

test('VY-004: mixed public+private answer refused; redirect hop revalidated and repinned', async () => {
  let requests = 0;
  await assert.rejects(
    () => fetchPublicUrl('https://mixed.example/', {}, {
      resolve: async () => [{ address: '93.184.216.34' }, { address: '::ffff:a00:1' }],
      requestFn: async () => { requests++; return new Response('ok'); },
    }),
    /private or reserved/,
  );
  assert.equal(requests, 0);

  const hops = [];
  await assert.rejects(
    () => fetchPublicUrl('https://ok.example/', {}, {
      resolve: async (host) => host === 'ok.example'
        ? [{ address: '93.184.216.34' }]
        : [{ address: '169.254.169.254' }],
      requestFn: async (url, init, addresses) => {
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

test('VY-004: pinned options keep hostname for Host/TLS SNI, lookup returns only validated', async () => {
  const addresses = [
    { address: '93.184.216.34', family: 4 },
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
  ];
  const options = buildPinnedRequestOptions(
    new URL('https://rebind.example:8443/path?q=1'),
    addresses,
    { headers: { Host: 'attacker.example' } },
  );
  assert.equal(options.hostname, 'rebind.example');
  assert.equal(options.servername, 'rebind.example');
  assert.equal(options.agent, false);
  assert.equal(options.headers.host, undefined);
  const all = await new Promise((resolvePromise, reject) => {
    options.lookup('anything.example', { all: true }, (err, addrs) => {
      if (err) reject(err); else resolvePromise(addrs);
    });
  });
  assert.deepEqual(all, addresses);
});

test('VY-004: real pinned socket dials validated IP while Host keeps the name', async () => {
  let seenHost;
  const server = http.createServer((req, res) => {
    seenHost = req.headers.host;
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('pinned-ok');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    // pinned.example does not resolve in real DNS; only the pinned
    // lookup can make this connect, and only to the validated address.
    const res = await pinnedRequest(
      new URL(`http://pinned.example:${port}/echo`),
      [{ address: '127.0.0.1', family: 4 }],
      {},
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'pinned-ok');
    assert.equal(seenHost, `pinned.example:${port}`);
  } finally {
    server.close();
  }
});
