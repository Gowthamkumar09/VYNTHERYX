import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { VYNTHERYX_BOT_BLUEPRINTS } from '../src/engine/bot-publisher.js';
import {
  assertPublicWebUrl,
  fetchPublicUrl,
  isBlockedIpAddress,
} from '../src/security/ssrf.js';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

describe('VY-001: hex IPv4-mapped IPv6 in API SSRF filter', () => {
  it('judges mapped/compatible forms by the embedded IPv4, any spelling', () => {
    for (const ip of [
      '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:7f00:0001',
      '::FFFF:7F00:0001', '0:0:0:0:0:ffff:7f00:1',
      '0:0:0:0:0:FFFF:7F00:0001', '[::ffff:7f00:1]',
      '::ffff:a00:1', // 10.0.0.1
      '::ffff:c0a8:101', // 192.168.1.1
      '::ffff:a9fe:a9fe', // 169.254.169.254
      '::7f00:1', '::1', '::',
    ]) {
      assert.equal(isBlockedIpAddress(ip), true, ip);
    }
    for (const ip of ['::ffff:808:808', '::ffff:5db8:d822', '8.8.8.8']) {
      assert.equal(isBlockedIpAddress(ip), false, ip);
    }
  });

  it('refuses hex-mapped URL host and DNS answer before any request', async () => {
    await assert.rejects(
      assertPublicWebUrl('http://[::ffff:7f00:1]/health'),
      /private or loopback/,
    );
    let requests = 0;
    await assert.rejects(
      fetchPublicUrl('https://mapped.example/', {}, {
        resolve: async () => [{ address: '::ffff:7f00:1' }],
        requestFn: async () => { requests++; return new Response('ok'); },
      }),
      /private or reserved/,
    );
    assert.equal(requests, 0);
  });
});

/* Executable network-guard probe: run under the real preload and try
 * every egress API the audit named, plus allowed loopback paths. */
const PROBE = `
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
const out = {};
const code = (e) => e?.code ?? String(e?.message ?? e).slice(0, 60);
const sync = (name, fn) => { try { fn(); out[name] = 'ALLOWED'; } catch (e) { out[name] = code(e); } };
const async_ = async (name, fn) => { try { await fn(); out[name] = 'ALLOWED'; } catch (e) { out[name] = code(e); } };
const server = http.createServer((req, res) => { res.end('loopback-ok'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
try {
  // Allowed loopback.
  out.fetchLoopback = await (await fetch('http://127.0.0.1:' + port + '/')).text();
  out.fetchLocalhost = await (await fetch('http://localhost:' + port + '/')).text();
  out.httpLoopback = await new Promise((resolvePromise, reject) => {
    http.get('http://127.0.0.1:' + port + '/', (res) => {
      let body = ''; res.on('data', (c) => { body += c; });
      res.on('end', () => resolvePromise(body));
    }).on('error', reject);
  });
  out.tcpLoopback = await new Promise((resolvePromise) => {
    const s = net.connect(port, '127.0.0.2', () => { s.end(); resolvePromise('connected'); });
    s.on('error', (e) => resolvePromise(code(e)));
    s.setTimeout(2000, () => { s.destroy(); resolvePromise('timeout'); });
  });
  // 127.0.0.2 may not route to the 127.0.0.1 listener on every OS; the
  // guard question is only whether it was blocked with EACCES.
  out.tcpLocalhost = await new Promise((resolvePromise) => {
    const s = net.connect({ port, host: 'localhost' }, () => { s.end(); resolvePromise('connected'); });
    s.on('error', (e) => resolvePromise(code(e)));
  });
  out.lookupLocalhost = await new Promise((resolvePromise) => {
    dns.lookup('localhost', (e, a) => resolvePromise(e ? code(e) : a));
  });
  out.lookup127Literal = (await dns.promises.lookup('127.255.255.255')).address;
  out.lookupV6Loopback = (await dns.promises.lookup('::1')).address;

  // VY-002: 127.-prefixed DNS names are not loopback.
  await async_('lookup127Name', () => dns.promises.lookup('127.attacker.example'));
  await async_('lookup127Name2', () => dns.promises.lookup('127.0.0.1.example'));
  sync('tcp127Name', () => net.connect(80, '127.attacker.example'));
  sync('http127Name', () => http.get('http://127.attacker.example/'));
  await async_('fetch127Name', () => fetch('http://127.attacker.example/'));

  // External egress, every API.
  await async_('lookupExternal', () => dns.promises.lookup('example.invalid'));
  sync('tcpExternalIp', () => net.connect(80, '203.0.113.1'));
  sync('tcpCreateConnectionExternal', () => net.createConnection(80, '203.0.113.1'));
  sync('tcpConnectOptionsExternal', () => net.connect({ port: 80, host: 'example.invalid' }));
  sync('tcpExternalName', () => net.connect(80, 'example.invalid'));
  sync('tcpIpcPath', () => net.connect('/tmp/vyn-guard.sock'));
  sync('httpExternal', () => http.get('http://example.invalid/'));
  sync('httpsExternal', () => https.get('https://example.invalid/'));
  await async_('fetchExternal', () => fetch('http://example.invalid/'));
  await async_('fetchCustomDispatcher', () => fetch('http://127.0.0.1:' + port + '/', { dispatcher: {} }));

  // VY-003: DNS-protocol resolution blocked outright, all surfaces.
  out.resolve4Cb = await new Promise((resolvePromise) => {
    dns.resolve4('example.invalid', (e) => resolvePromise(e ? code(e) : 'ALLOWED'));
  });
  await async_('resolvePromise', () => dns.promises.resolve('example.invalid'));
  await async_('resolve4Promise', () => dns.promises.resolve4('localhost'));
  await async_('resolve6Promise', () => dns.promises.resolve6('example.invalid'));
  await async_('reversePromise', () => dns.promises.reverse('8.8.8.8'));
  out.resolverCb = await new Promise((resolvePromise) => {
    new dns.Resolver().resolve4('example.invalid', (e) => resolvePromise(e ? code(e) : 'ALLOWED'));
  });
  await async_('resolverPromise', () => new dns.promises.Resolver().resolveTxt('example.invalid'));

  // VY-003: UDP blocked outright, both entry points.
  sync('udpCreateSocket', () => dgram.createSocket('udp4'));
  sync('udpSocketCtor', () => new dgram.Socket({ type: 'udp4' }));

  // Custom lookup cannot steer a loopback name to a public address.
  const steer = (hostname, options, cb) => {
    const callback = typeof options === 'function' ? options : cb;
    if (options?.all) return callback(null, [{ address: '93.184.216.34', family: 4 }]);
    return callback(null, '93.184.216.34', 4);
  };
  out.tcpSteeredLookup = await new Promise((resolvePromise) => {
    const s = net.connect({ port, host: 'localhost', lookup: steer });
    s.on('connect', () => { s.end(); resolvePromise('ALLOWED'); });
    s.on('error', (e) => resolvePromise(code(e)));
    s.setTimeout(2000, () => { s.destroy(); resolvePromise('timeout'); });
  });
} finally {
  server.close();
}
console.log(JSON.stringify(out));
`;

describe('VY-002/003: network guard executable probe', () => {
  it('blocks 127.-names, UDP and DNS resolve*; loopback still works', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-guard-'));
    const probePath = path.join(dir, 'probe.mjs');
    fs.writeFileSync(probePath, PROBE);
    const guardPath = path.resolve(here, '../src/security/network-guard.mjs');
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--import', guardPath, probePath],
      { timeout: 20_000 },
    );
    const out = JSON.parse(stdout.trim().split('\n').at(-1)!) as Record<string, string>;

    // Allowed loopback paths.
    assert.equal(out.fetchLoopback, 'loopback-ok');
    assert.equal(out.fetchLocalhost, 'loopback-ok');
    assert.equal(out.httpLoopback, 'loopback-ok');
    assert.notEqual(out.tcpLoopback, 'EACCES', '127.0.0.2 literal not guard-blocked');
    assert.equal(out.tcpLocalhost, 'connected');
    assert.ok(['127.0.0.1', '::1'].includes(out.lookupLocalhost), out.lookupLocalhost);
    assert.equal(out.lookup127Literal, '127.255.255.255');
    assert.equal(out.lookupV6Loopback, '::1');

    // Everything else is guard-blocked with EACCES.
    for (const key of [
      'lookup127Name', 'lookup127Name2', 'tcp127Name', 'http127Name',
      'fetch127Name', 'lookupExternal', 'tcpExternalIp', 'tcpExternalName',
      'tcpCreateConnectionExternal', 'tcpConnectOptionsExternal',
      'tcpIpcPath', 'httpExternal', 'httpsExternal', 'fetchExternal',
      'fetchCustomDispatcher', 'resolve4Cb', 'resolvePromise',
      'resolve4Promise', 'resolve6Promise', 'reversePromise',
      'resolverCb', 'resolverPromise', 'udpCreateSocket', 'udpSocketCtor',
      'tcpSteeredLookup',
    ]) {
      assert.equal(out[key], 'EACCES', `${key} = ${out[key]}`);
    }
  });
});

describe('VY-001/004: generated Research Agent bot template', () => {
  it('template code passes its own tests incl. hex-mapped + rebinding', async () => {
    const bp = VYNTHERYX_BOT_BLUEPRINTS.find((b) => b.repoName === 'VYNTHERYX-Research-Agent');
    assert.ok(bp, 'research bot blueprint exists');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-bot-template-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.mkdirSync(path.join(dir, 'test'));
    fs.writeFileSync(path.join(dir, 'src/agent.mjs'), bp.coreLogicCode);
    fs.writeFileSync(path.join(dir, 'test/agent.test.mjs'), bp.testCode);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // else the child runner suppresses output
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--test', 'test/agent.test.mjs'],
      { cwd: dir, timeout: 20_000, env },
    );
    assert.match(stdout, /pass [1-9]/);
    assert.doesNotMatch(stdout, /fail [1-9]/);
  });
});
