/**
 * Loopback-only network guard for generated/untrusted Node code.
 *
 * Loaded with `node --import .../network-guard.mjs` before the entrypoint.
 * It blocks DNS, TCP, HTTP(S) and fetch egress to non-loopback hosts.
 * This is defence-in-depth inside Node's permission model, not a kernel
 * network namespace: native addons/workers/child processes are denied by
 * --permission, and a container is still required for a hard boundary.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const isLoopback = (host) => {
  const h = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || h.startsWith('127.');
};
const blocked = (kind, host) => {
  const err = new Error(`VYNTHERYX sandbox: ${kind} egress blocked to ${String(host).slice(0, 80)}`);
  err.code = 'EACCES';
  return err;
};

const originalLookup = dns.lookup.bind(dns);
dns.lookup = (hostname, ...args) => {
  if (!isLoopback(hostname)) {
    const cb = args[args.length - 1];
    if (typeof cb === 'function') return process.nextTick(cb, blocked('DNS', hostname));
    throw blocked('DNS', hostname);
  }
  return originalLookup(hostname, ...args);
};
if (dns.promises?.lookup) {
  const originalPromiseLookup = dns.promises.lookup.bind(dns.promises);
  dns.promises.lookup = async (hostname, ...args) => {
    if (!isLoopback(hostname)) throw blocked('DNS', hostname);
    return originalPromiseLookup(hostname, ...args);
  };
}

const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  const first = args[0];
  const host = typeof first === 'object' && first !== null
    ? first.host ?? first.hostname ?? 'localhost'
    : typeof args[1] === 'string' ? args[1] : 'localhost';
  // Unix sockets / IPC paths are also denied: generated code gets loopback TCP only.
  if ((typeof first === 'object' && first?.path) || !isLoopback(host)) {
    throw blocked('TCP/IPC', host);
  }
  return originalConnect.apply(this, args);
};

const hostFromRequestArgs = (args) => {
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    try { return new URL(first).hostname; } catch { return ''; }
  }
  if (first && typeof first === 'object') {
    return first.hostname ?? String(first.host ?? '').split(':')[0];
  }
  return '';
};
for (const mod of [http, https]) {
  const originalRequest = mod.request.bind(mod);
  mod.request = (...args) => {
    const host = hostFromRequestArgs(args);
    if (host && !isLoopback(host)) throw blocked('HTTP', host);
    return originalRequest(...args);
  };
  const originalGet = mod.get.bind(mod);
  mod.get = (...args) => {
    const host = hostFromRequestArgs(args);
    if (host && !isLoopback(host)) throw blocked('HTTP', host);
    return originalGet(...args);
  };
}

if (typeof globalThis.fetch === 'function') {
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => {
    const raw = typeof input === 'string' ? input : input?.url;
    let host = '';
    try { host = new URL(raw).hostname; } catch { /* invalid URL: let fetch reject it */ }
    if (host && !isLoopback(host)) return Promise.reject(blocked('fetch', host));
    return originalFetch(input, init);
  };
}
