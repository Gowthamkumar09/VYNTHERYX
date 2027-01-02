/**
 * Loopback-only network guard for generated/untrusted Node code.
 *
 * Loaded with `node --import .../network-guard.mjs` before the entrypoint.
 * It blocks DNS, TCP, HTTP(S), fetch and UDP egress to non-loopback hosts:
 *  - dns.lookup / dns.promises.lookup: loopback names/literals only.
 *  - dns.resolve* / reverse (callback, promise and Resolver instances):
 *    blocked outright — these issue real DNS-protocol queries to the
 *    configured resolver, so even a "loopback" query is network egress
 *    and a covert channel. Hosts-file lookup above is the loopback path.
 *  - node:dgram: blocked outright (no UDP at all, loopback included).
 *  - net.Socket connect (covers net/tls/http2), http/https, fetch:
 *    loopback literals / localhost only.
 *
 * HONEST LIMIT: this is in-process monkey-patching — defence-in-depth
 * inside Node's permission model, NOT a hard boundary and NOT a
 * container/kernel network namespace. Code that reaches a native addon,
 * a worker, a child process or an unpatched internal API may bypass it;
 * --permission denies those routes for generated code, and OS/container
 * network isolation (e.g. `--network none` plus an explicit loopback
 * proxy) is still required for a hard boundary on a host that offers it.
 */
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * True only for loopback destinations: `localhost` (optionally with a
 * trailing dot), the IPv6 loopback in any spelling, IPv4-mapped/
 * compatible forms embedding a 127/8 address, and valid IPv4 literals
 * in 127.0.0.0/8. VY-002: a DNS *name* that merely begins with `127.`
 * (127.attacker.example) is NOT loopback — only a parsed IPv4 literal
 * whose first octet is 127 qualifies.
 */
const isLoopback = (host) => {
  const h = String(host ?? '').trim().toLowerCase()
    .replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost') return true;
  if (net.isIPv4(h)) return Number(h.split('.')[0]) === 127;
  if (net.isIPv6(h)) {
    let addr = h.split('%')[0];
    if (addr.includes('.')) {
      const last = addr.slice(addr.lastIndexOf(':') + 1);
      if (net.isIPv4(last)) {
        const [a, b, c, d] = last.split('.').map(Number);
        addr = addr.slice(0, addr.lastIndexOf(':') + 1) +
          ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
      }
    }
    const [left, right] = addr.split('::');
    const lg = left ? left.split(':').filter(Boolean) : [];
    const rg = right ? right.split(':').filter(Boolean) : [];
    const groups = addr.includes('::')
      ? [...lg, ...Array(Math.max(0, 8 - lg.length - rg.length)).fill('0'), ...rg]
      : addr.split(':');
    const g = groups.map((x) => parseInt(x || '0', 16));
    if (g.length !== 8 || g.some((x) => Number.isNaN(x))) return false;
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
    // IPv4-mapped/compatible embedding a 127/8 address, any spelling
    // (::ffff:127.0.0.1, ::ffff:7f00:1, expanded forms).
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
      return (g[6] >> 8) === 127;
    }
    return false;
  }
  return false;
};
const blocked = (kind, host) => {
  const err = new Error(`VYNTHERYX sandbox: ${kind} egress blocked to ${String(host).slice(0, 80)}`);
  err.code = 'EACCES';
  return err;
};

/* DNS hosts-file lookup: loopback only. */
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
if (dns.promises?.lookupService) {
  const originalLookupService = dns.promises.lookupService.bind(dns.promises);
  dns.promises.lookupService = async (address, port) => {
    if (!isLoopback(address)) throw blocked('DNS', address);
    return originalLookupService(address, port);
  };
}
const originalCallbackLookupService = dns.lookupService?.bind(dns);
if (originalCallbackLookupService) {
  dns.lookupService = (address, port, callback) => {
    if (!isLoopback(address)) {
      if (typeof callback === 'function') {
        return process.nextTick(callback, blocked('DNS', address));
      }
      throw blocked('DNS', address);
    }
    return originalCallbackLookupService(address, port, callback);
  };
}

/* VY-003: DNS-protocol resolution is blocked outright, on the module
 * functions, the promise API and Resolver instances alike (patching
 * the prototypes covers `new dns.Resolver()` too). */
const RESOLVE_METHODS = [
  'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa',
  'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs',
  'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTlsa',
  'resolveTxt', 'reverse',
];
for (const name of RESOLVE_METHODS) {
  if (typeof dns[name] === 'function') {
    dns[name] = (hostname, ...args) => {
      const cb = args[args.length - 1];
      if (typeof cb === 'function') return process.nextTick(cb, blocked('DNS', hostname));
      throw blocked('DNS', hostname);
    };
  }
  if (typeof dns.promises?.[name] === 'function') {
    dns.promises[name] = async (hostname) => { throw blocked('DNS', hostname); };
  }
  for (const ResolverClass of [dns.Resolver, dns.promises?.Resolver]) {
    if (ResolverClass?.prototype && typeof ResolverClass.prototype[name] === 'function') {
      const isPromiseResolver = ResolverClass === dns.promises?.Resolver;
      ResolverClass.prototype[name] = function blockedResolve(hostname, ...args) {
        if (isPromiseResolver) return Promise.reject(blocked('DNS', hostname));
        const cb = args[args.length - 1];
        if (typeof cb === 'function') return process.nextTick(cb, blocked('DNS', hostname));
        throw blocked('DNS', hostname);
      };
    }
  }
}

/* VY-003: no UDP at all. Both entry points are replaced so neither
 * dgram.createSocket() nor `new dgram.Socket()` yields a socket. */
dgram.createSocket = () => { throw blocked('UDP', 'dgram'); };
dgram.Socket = class BlockedUdpSocket {
  constructor() { throw blocked('UDP', 'dgram'); }
};

/* TCP/IPC: loopback only (net.connect/createConnection, tls and http2
 * all funnel through Socket.prototype.connect). */
const originalConnect = net.Socket.prototype.connect;
// A loopback *name* must also dial a loopback *address*: wrap whatever
// lookup the connection will use (caller's custom lookup, or the system
// one for `localhost`) and refuse any non-loopback answer, so a custom
// lookup/agent cannot steer a "localhost" connect to a public IP.
const guardLookup = (lookupFn) => (hostname, options, callback) => {
  const cb = typeof options === 'function' ? options : callback;
  const opts = typeof options === 'function' ? {} : options;
  return lookupFn(hostname, opts, (err, address, family) => {
    if (err) return cb(err);
    const answers = Array.isArray(address) ? address : [{ address, family }];
    if (!answers.length || answers.some((a) => !isLoopback(a.address))) {
      return cb(blocked('TCP/IPC', answers[0]?.address ?? hostname));
    }
    return Array.isArray(address) ? cb(null, address) : cb(null, address, family);
  });
};
net.Socket.prototype.connect = function connect(...args) {
  let first = args[0];
  let rest = args.slice(1);
  // net.connect()/undici pre-normalize into [options, callback] tagged
  // with Symbol(normalizedArgs); unwrap so the checks below see the
  // real options instead of an array with no host/port.
  if (Array.isArray(first) && first[0] && typeof first[0] === 'object') {
    rest = typeof first[1] === 'function' ? [first[1]] : [];
    first = first[0];
  }
  // connect(path) is a Unix/IPC socket: denied, loopback TCP only.
  if (typeof first === 'string') throw blocked('TCP/IPC', first);
  const isOptions = typeof first === 'object' && first !== null;
  const host = isOptions
    ? first.host ?? first.hostname ?? 'localhost'
    : typeof args[1] === 'string' ? args[1] : 'localhost';
  if ((isOptions && first?.path) || !isLoopback(host)) {
    throw blocked('TCP/IPC', host);
  }
  if (!net.isIP(String(host))) {
    if (isOptions) {
      const guarded = { ...first, lookup: guardLookup(first.lookup ?? originalLookup) };
      return originalConnect.call(this, guarded, ...rest);
    }
    // Positional connect(port[, host][, callback]): normalize so the
    // guarded lookup applies here too.
    const callback = args.find((a) => typeof a === 'function');
    return originalConnect.call(this, {
      port: first, host, lookup: guardLookup(originalLookup),
    }, callback);
  }
  return isOptions
    ? originalConnect.call(this, first, ...rest)
    : originalConnect.apply(this, args);
};

const hostFromRequestArgs = (args) => {
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    try { return new URL(first).hostname; } catch { return ''; }
  }
  if (first && typeof first === 'object') {
    // A caller-supplied lookup/agent could steer the dial elsewhere;
    // the socket connect guard still sees the final host, and a custom
    // lookup returning a public IP is caught there. Hostname here is
    // the first, cheap check.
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
    // A caller-supplied undici dispatcher could dial anywhere behind a
    // loopback URL; generated code gets the default dispatcher only.
    if (init?.dispatcher) return Promise.reject(blocked('fetch', 'custom dispatcher'));
    return originalFetch(input, init);
  };
}
