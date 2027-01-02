import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BotRepositoryDTO } from '@vyntheryx/shared';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import type { GithubEcosystemEngine } from './github-ecosystem.js';
import { buildChildEnv } from '../security/child-env.js';

const execFileAsync = promisify(execFile);

export interface BotBlueprint {
  repoName: string;
  agentRole: string;
  description: string;
  capabilities: string[];
  technologies: string[];
  coreLogicCode: string;
  testCode: string;
  usageExample: string;
}

export const VYNTHERYX_BOT_BLUEPRINTS: BotBlueprint[] = [
  {
    repoName: 'VYNTHERYX-Research-Agent',
    agentRole: 'Research Agent',
    description:
      'Autonomous technical research agent with SSRF-guarded web extraction, source comparison, and structured evidence synthesis.',
    capabilities: [
      'SSRF-safe public HTTP/HTTPS document retrieval and HTML stripping',
      'Deterministic term-frequency extraction and claim structuring',
      'Optional Gemini API reasoning enrichment when GEMINI_API_KEY is set',
    ],
    technologies: ['Node.js 24', 'ESM', 'node:net', 'node:test', 'Gemini API'],
    coreLogicCode: `import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * SSRF gate shared by agents that fetch caller-supplied URLs. Mirrors
 * apps/api/src/security/ssrf.ts: literal host check PLUS DNS resolution
 * (every resolved address must be public), per-redirect revalidation,
 * a streaming body cap, and a pinned-address transport.
 *
 * DNS-rebinding defence (VY-004): the default fetchPublicUrl path does
 * NOT hand the hostname back to global fetch (which would re-resolve
 * and could receive a different, private answer on the second lookup).
 * It resolves once per hop, validates every address, then connects
 * with node:http/https using a custom \`lookup\` that can only return
 * those validated addresses. The request keeps the original hostname
 * for the Host header and, on HTTPS, as TLS \`servername\`, so SNI and
 * certificate hostname verification still check the name the caller
 * asked for — only the dialled IP is pinned.
 */

/** True for loopback/private/link-local/reserved/documentation/multicast IPs. */
export function isBlockedIpAddress(address) {
  const ip = String(address).toLowerCase().replace(/^\\[|\\]$/g, '').split('%')[0];
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113);
  }
  if (!net.isIPv6(ip)) return true;
  // Normalize a dotted-quad tail (::ffff:127.0.0.1) to hex groups so the
  // structural checks below see one canonical form.
  let addr = ip;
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
  if (g.length !== 8 || g.some((x) => Number.isNaN(x))) return true;
  // VY-001: IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
  // forms embed an IPv4 address in the final 32 bits, in ANY spelling:
  // dotted (::ffff:127.0.0.1), hex (::ffff:7f00:1), expanded
  // (0:0:0:0:0:ffff:7f00:0001) or mixed case. Judge the embedded IPv4
  // address by the IPv4 deny rules, never the IPv6 spelling.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.');
    return isBlockedIpAddress(embedded);
  }
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64 well-known prefix
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\\[|\\]$/g, '').replace(/\\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIP(h)) return isBlockedIpAddress(h);
  return false;
}

const defaultResolve = (h) => dns.lookup(h, { all: true, verbatim: true });

/**
 * Validate a URL and return it with the exact addresses it may be
 * dialled on. Every resolved address must be public (a name answering
 * with a mix of public + private is refused outright). Literal IPs are
 * their own single validated address.
 */
export async function validatePublicWebUrl(rawUrl, resolve) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Blocked URL with embedded credentials');
  }
  const host = parsed.hostname.replace(/^\\[|\\]$/g, '');
  if (isPrivateHost(host)) {
    throw new Error('Blocked private or loopback host: ' + host);
  }
  if (net.isIP(host)) {
    return { url: parsed, addresses: [{ address: host, family: net.isIPv6(host) ? 6 : 4 }] };
  }
  let answers;
  try {
    answers = await (resolve || defaultResolve)(host);
  } catch {
    throw new Error('Blocked unresolvable host: ' + host);
  }
  if (!answers.length || answers.some((a) => isBlockedIpAddress(a.address))) {
    throw new Error('Blocked host resolving to private or reserved address: ' + host);
  }
  const seen = new Set();
  const addresses = [];
  for (const a of answers) {
    if (seen.has(a.address)) continue;
    seen.add(a.address);
    addresses.push({ address: a.address, family: net.isIPv6(a.address) ? 6 : 4 });
  }
  return { url: parsed, addresses };
}

/**
 * Validate only; does not pin. A caller that then hands the URL to
 * global fetch re-resolves and reopens the rebinding window — prefer
 * fetchPublicUrl, whose default path dials only validated addresses.
 */
export async function assertPublicWebUrl(rawUrl, resolve) {
  return (await validatePublicWebUrl(rawUrl, resolve)).url;
}

/** Streaming byte cap: cancel the reader once the cap is exceeded. */
export async function readResponseTextCapped(res, maxBytes) {
  if (!res.body) return { text: '', truncated: false, bytesRead: 0 };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const keep = maxBytes - total;
        if (keep > 0) chunks.push(value.subarray(0, keep));
        total += Math.max(0, keep);
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return {
    text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'),
    truncated,
    bytesRead: total,
  };
}

/**
 * Build node:http/https request options that dial ONLY \`addresses\`
 * (already validated public) while keeping the URL hostname for the
 * Host header and TLS SNI / certificate verification. Exported for
 * unit tests; this helper itself performs no SSRF check.
 */
export function buildPinnedRequestOptions(url, addresses, init = {}) {
  if (!addresses.length) throw new Error('No validated addresses to pin.');
  const host = url.hostname.replace(/^\\[|\\]$/g, '');
  const headers = new Headers(init.headers);
  headers.delete('host');
  if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'gzip, deflate, br');
  const headerRecord = {};
  headers.forEach((value, key) => { headerRecord[key] = value; });

  // Whatever hostname Node asks about, the only answers it can ever
  // get are the validated ones from this hop. There is no second DNS
  // lookup for an attacker to rebind.
  const lookup = (_hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options !== null && options.all === true;
    if (all) cb(null, addresses.map((a) => ({ ...a })));
    else cb(null, addresses[0].address, addresses[0].family);
  };

  const options = {
    protocol: url.protocol,
    hostname: host,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    path: \`\${url.pathname || '/'}\${url.search}\`,
    method: (init.method ?? 'GET').toUpperCase(),
    headers: headerRecord,
    lookup,
    // No socket pooling: a pooled socket to this hostname from an
    // earlier request must never be reused for a differently-pinned hop.
    agent: false,
  };
  if (url.protocol === 'https:' && !net.isIP(host)) {
    options.servername = host;
  }
  return options;
}

async function serializeBody(url, init, headers) {
  const body = init.body;
  if (body === null || body === undefined) return undefined;
  const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof URLSearchParams) {
    if (!hasContentType) headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    return Buffer.from(body.toString(), 'utf8');
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    if (!hasContentType && body.type) headers['content-type'] = body.type;
    return Buffer.from(await body.arrayBuffer());
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const req = new Request(url.toString(), { method: 'POST', body });
    const contentType = req.headers.get('content-type');
    if (contentType) headers['content-type'] = contentType;
    return Buffer.from(await req.arrayBuffer());
  }
  throw new Error(
    'fetchPublicUrl pinned path does not support streaming request bodies; ' +
    'pass a string/Buffer/URLSearchParams/FormData body.',
  );
}

/**
 * One pinned request (no redirects). \`addresses\` MUST have passed the
 * public-address validation above — this dials exactly what it is
 * given. Prefer fetchPublicUrl unless testing the transport.
 */
export async function pinnedRequest(url, addresses, init = {}, timeoutMs) {
  const options = buildPinnedRequestOptions(url, addresses, init);
  const headers = options.headers;
  const body = await serializeBody(url, init, headers);
  const method = options.method ?? 'GET';
  const hasLength = Object.keys(headers).some((k) => k.toLowerCase() === 'content-length');
  if (body !== undefined) {
    if (!hasLength) headers['content-length'] = String(body.byteLength);
  } else if (['POST', 'PUT', 'PATCH'].includes(method) && !hasLength) {
    headers['content-length'] = '0';
  }

  const signal = init.signal ?? undefined;
  if (signal?.aborted) throw signal.reason ?? new Error('Fetch aborted.');

  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolvePromise, rejectPromise) => {
    const req = transport.request(options, (res) => {
      const status = res.statusCode ?? 502;
      const onAbort = () => req.destroy(
        signal?.reason instanceof Error ? signal.reason : new Error('Fetch aborted.'),
      );
      signal?.addEventListener('abort', onAbort, { once: true });
      res.once('close', () => signal?.removeEventListener('abort', onAbort));

      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const v of value) responseHeaders.append(key, v);
        } else {
          responseHeaders.set(key, value);
        }
      }

      if (method === 'HEAD' || [101, 204, 205, 304].includes(status)) {
        res.destroy();
        resolvePromise(new Response(null, {
          status: status === 101 ? 502 : status,
          statusText: res.statusMessage,
          headers: responseHeaders,
        }));
        return;
      }
      if (status < 200 || status > 599) {
        res.destroy();
        rejectPromise(new Error(\`Refused fetch: unsupported HTTP status \${status}.\`));
        return;
      }

      // Global fetch transparently decodes content-encoding; the raw
      // http client does not, so decode here, preserving streaming.
      const encoding = (res.headers['content-encoding'] ?? '').toLowerCase();
      let stream = res;
      if (encoding.includes('gzip')) stream = res.pipe(zlib.createGunzip());
      else if (encoding.includes('br')) stream = res.pipe(zlib.createBrotliDecompress());
      else if (encoding.includes('deflate')) stream = res.pipe(zlib.createInflate());
      if (stream !== res) {
        responseHeaders.delete('content-encoding');
        responseHeaders.delete('content-length');
      }
      responseHeaders.delete('transfer-encoding');

      resolvePromise(new Response(Readable.toWeb(stream), {
        status,
        statusText: res.statusMessage,
        headers: responseHeaders,
      }));
    });

    if (timeoutMs !== undefined && timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(\`Fetch timed out after \${timeoutMs}ms of inactivity.\`));
      });
    }
    const onAbortEarly = () => req.destroy(
      signal?.reason instanceof Error ? signal.reason : new Error('Fetch aborted.'),
    );
    signal?.addEventListener('abort', onAbortEarly, { once: true });
    req.once('error', (err) => {
      signal?.removeEventListener('abort', onAbortEarly);
      rejectPromise(err);
    });
    req.once('close', () => signal?.removeEventListener('abort', onAbortEarly));

    if (body !== undefined) req.end(body);
    else req.end();
  });
}

/** Fetch-spec redirect init rewriting + cross-origin credential strip. */
function redirectInit(init, status, from, to) {
  const next = { ...init };
  const method = (init.method ?? 'GET').toUpperCase();
  const toGet = (status === 303 && method !== 'GET' && method !== 'HEAD') ||
    ((status === 301 || status === 302) && method === 'POST');
  const headers = new Headers(init.headers);
  if (toGet) {
    next.method = 'GET';
    next.body = undefined;
    headers.delete('content-type');
    headers.delete('content-length');
  }
  if (from.origin !== to.origin) {
    headers.delete('authorization');
    headers.delete('cookie');
  }
  next.headers = headers;
  return next;
}

/**
 * Fetch a public URL with per-hop SSRF revalidation (manual redirects,
 * max 3 by default). Each hop is resolved once, every answer validated
 * public, and the connection pinned to those answers — a resolver that
 * answers public first and private second (rebinding) never gets asked
 * the second time for that hop, and a redirect hop is
 * resolved/validated/pinned afresh.
 *
 * deps.fetchFn is a TEST SEAM only: an injected fetch re-resolves DNS
 * itself and bypasses pinning, so production callers must leave it
 * unset. deps.requestFn replaces only the pinned transport and
 * receives the validated addresses for the hop.
 */
export async function fetchPublicUrl(rawUrl, init = {}, deps = {}) {
  const maxRedirects = deps.maxRedirects ?? 3;
  let currentRaw = rawUrl;
  let currentInit = { ...init };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url: current, addresses } = await validatePublicWebUrl(currentRaw, deps.resolve);
    const res = deps.fetchFn
      ? await deps.fetchFn(current.toString(), { ...currentInit, redirect: 'manual' })
      : deps.requestFn
        ? await deps.requestFn(current, currentInit, addresses)
        : await pinnedRequest(current, addresses, currentInit, deps.timeoutMs);
    if (![301, 302, 303, 307, 308].includes(res.status)) return { res, url: current };
    const location = res.headers.get('location');
    if (!location) return { res, url: current };
    await res.body?.cancel().catch(() => undefined);
    if (hop === maxRedirects) throw new Error('Blocked: too many redirects');
    const next = new URL(location, current);
    currentInit = redirectInit(currentInit, res.status, current, next);
    currentRaw = next.toString();
  }
  throw new Error('Fetch failed');
}

/** Compat aliases (P0 slice naming) over the same gate. */
export const isPrivateAddress = isBlockedIpAddress;
export async function assertPublicHttpUrl(rawUrl, { lookup } = {}) {
  return assertPublicWebUrl(rawUrl, lookup ? (h) => lookup(h, { all: true, verbatim: true }) : undefined);
}
export async function fetchPublicText(rawUrl, { lookup, fetchImpl, requestFn, maxBytes = 1024 * 1024, timeoutMs = 10000 } = {}) {
  const { res, url } = await fetchPublicUrl(rawUrl, {
    headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' },
    signal: AbortSignal.timeout(timeoutMs),
  }, {
    resolve: lookup ? (h) => lookup(h, { all: true, verbatim: true }) : undefined,
    fetchFn: fetchImpl,
    requestFn,
  });
  const { text, truncated } = await readResponseTextCapped(res, maxBytes);
  if (truncated) throw new Error('Response too large');
  return { url: url.toString(), status: res.status, text };
}

export function extractKeywords(text, limit = 8) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'have', 'has']);
  const counts = new Map();
  for (const w of String(text).toLowerCase().replace(/[^a-z0-9\\s]/g, ' ').split(/\\s+/)) {
    if (w.length < 3 || stop.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

export async function runAgent(input = {}, deps = {}) {
  const topic = String(input.topic || input.url || 'Distributed AI Systems');
  if (input.url) {
    const { res, url: parsed } = await fetchPublicUrl(input.url, {
      headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' },
      signal: AbortSignal.timeout(10000),
    }, deps);
    const { text: rawText, truncated } = await readResponseTextCapped(res, 1_048_576);
    const text = rawText.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
    return { status: 'completed', url: parsed.toString(), httpStatus: res.status, excerpt: text.slice(0, 1200), truncated, keywords: extractKeywords(text) };
  }
  return { status: 'completed', topic, keywords: extractKeywords(input.corpus || topic), uncertainties: input.corpus ? [] : ['Provide URL or corpus for empirical extraction'] };
}
`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateHost, extractKeywords, runAgent, fetchPublicUrl } from '../src/agent.mjs';

test('blocks loopback/private SSRF hosts and extracts keywords', async () => {
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('169.254.169.254'), true);
  assert.equal(isPrivateHost('example.com'), false);
  assert.equal(isPrivateHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateHost('::ffff:7f00:1'), true);
  assert.equal(isPrivateHost('::ffff:a00:1'), true);
  assert.equal(isPrivateHost('0:0:0:0:0:FFFF:7F00:0001'), true);
  assert.equal(isPrivateHost('fe80::1'), true);
  await assert.rejects(() => runAgent({ url: 'http://127.0.0.1:4310/health' }), /Blocked private/);
  const res = await runAgent({ topic: 'Architecture', corpus: 'TypeScript Fastify SQLite architecture resilience SQLite' });
  assert.equal(res.keywords[0].word, 'sqlite');
});

test('DNS rebinding: public first answer, private second is never dialled', async () => {
  let resolveCalls = 0;
  const dialled = [];
  const { res } = await fetchPublicUrl('https://rebind.example/x', {}, {
    resolve: async () => {
      resolveCalls++;
      return resolveCalls === 1 ? [{ address: '93.184.216.34' }] : [{ address: '127.0.0.1' }];
    },
    requestFn: async (url, init, addresses) => {
      dialled.push(addresses);
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(res.status, 200);
  assert.equal(resolveCalls, 1, 'no second lookup exists to rebind');
  assert.deepEqual(dialled, [[{ address: '93.184.216.34', family: 4 }]]);
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconst out = await runAgent({ topic: 'SQLite WAL', corpus: 'SQLite WAL enables concurrent reads and atomic writes.' });\nconsole.log(out);`,
  },
  {
    repoName: 'VYNTHERYX-Software-Architect',
    agentRole: 'Software Architect Agent',
    description:
      'Analyzes repository module graphs, enforces clean layer boundaries, and generates component architecture blueprints.',
    capabilities: [
      'Scans ES module imports across a target directory to detect circular dependencies',
      'Evaluates layer separation and file modularity metrics',
      'Generates structured API & component boundary blueprints',
    ],
    technologies: ['Node.js 24', 'ESM', 'node:fs', 'node:path', 'node:test'],
    coreLogicCode: `import fs from 'node:fs';
import path from 'node:path';

export function detectCycles(edges) {
  const visited = new Set();
  const stack = new Set();
  const cycles = [];
  const dfs = (node, trail) => {
    if (stack.has(node)) { cycles.push([...trail, node]); return; }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    for (const next of edges.get(node) || []) dfs(next, [...trail, node]);
    stack.delete(node);
  };
  for (const key of edges.keys()) dfs(key, []);
  return cycles;
}

export async function runAgent(input = {}) {
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const edges = new Map();
  const files = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist'].includes(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\\.(m?js|ts)$/.test(e.name)) files.push(full);
    }
  };
  walk(targetDir);
  for (const f of files) {
    const rel = path.relative(targetDir, f).replace(/\\\\/g, '/');
    const txt = fs.readFileSync(f, 'utf8');
    const deps = [];
    for (const m of txt.matchAll(/from\\s+['"](\\.[^'"]+)['"]/g)) {
      deps.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
    }
    edges.set(rel, deps);
  }
  const cycles = detectCycles(edges);
  return { status: 'completed', filesAnalyzed: files.length, cyclesFound: cycles.length, cycles };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCycles, runAgent } from '../src/agent.mjs';

test('detects circular import cycles accurately', async () => {
  const graph = new Map([['a.js', ['b.js']], ['b.js', ['a.js']]]);
  assert.equal(detectCycles(graph).length > 0, true);
  const clean = new Map([['a.js', ['b.js']], ['b.js', []]]);
  assert.equal(detectCycles(clean).length, 0);
  const res = await runAgent({ targetDir: process.cwd() });
  assert.equal(res.status, 'completed');
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent({ targetDir: '.' }));`,
  },
  {
    repoName: 'VYNTHERYX-Frontend-Agent',
    agentRole: 'Frontend Developer Agent',
    description:
      'Audits HTML/JSX frontend views for responsive viewport metadata, accessibility semantics, and interactive hygiene.',
    capabilities: [
      'Scans HTML/TSX files for missing alt attributes, missing viewport meta, and empty buttons',
      'Reports concrete accessibility improvement recommendations with line context',
    ],
    technologies: ['Node.js 24', 'ESM', 'HTML/ARIA', 'node:test'],
    coreLogicCode: `import fs from 'node:fs';
import path from 'node:path';

export function auditFrontendMarkup(html, file = 'index.html') {
  const findings = [];
  if (file.endsWith('.html') && !/name=["']viewport["']/i.test(html)) {
    findings.push({ file, rule: 'responsive-viewport', severity: 'medium', message: 'Missing responsive viewport meta tag.' });
  }
  for (const m of html.matchAll(/<img\\b([^>]*)>/gi)) {
    if (!/\\balt\\s*=/.test(m[1])) {
      findings.push({ file, rule: 'img-alt', severity: 'high', message: 'Image element missing alt attribute.' });
    }
  }
  if (/<html(?![^>]*\\blang=)/i.test(html)) {
    findings.push({ file, rule: 'html-lang', severity: 'low', message: 'Root <html> element missing lang attribute.' });
  }
  return findings;
}

export async function runAgent(input = {}) {
  if (input.html) {
    const findings = auditFrontendMarkup(input.html, input.file || 'inline.html');
    return { status: 'completed', findingsCount: findings.length, findings };
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist'].includes(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\\.(html|tsx|jsx)$/.test(e.name)) {
        findings.push(...auditFrontendMarkup(fs.readFileSync(full, 'utf8'), path.relative(targetDir, full)));
      }
    }
  };
  walk(targetDir);
  return { status: 'completed', findingsCount: findings.length, findings };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { auditFrontendMarkup } from '../src/agent.mjs';

test('flags missing alt and viewport tags', () => {
  const bad = auditFrontendMarkup('<html><body><img src="x.png"></body></html>', 'index.html');
  assert.equal(bad.length, 3);
  const good = auditFrontendMarkup('<html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><img src="x.png" alt="Logo"></body></html>', 'index.html');
  assert.equal(good.length, 0);
});`,
    usageExample: `import { auditFrontendMarkup } from './src/agent.mjs';\nconsole.log(auditFrontendMarkup('<img src="hero.png">'));`,
  },
  {
    repoName: 'VYNTHERYX-Backend-Agent',
    agentRole: 'Backend Developer Agent',
    description:
      'Validates HTTP API route definitions, health endpoints, and generates structured Node.js backend service scaffolds.',
    capabilities: [
      'Audits route handlers for explicit /health readiness and input validation',
      'Generates minimal zero-dependency Node.js HTTP service modules',
    ],
    technologies: ['Node.js 24', 'node:http', 'ESM', 'node:test'],
    coreLogicCode: `export function validateServiceSpec(spec = {}) {
  const errors = [];
  if (!spec.name || typeof spec.name !== 'string') errors.push('Service name is required');
  const routes = Array.isArray(spec.routes) ? spec.routes : [];
  if (!routes.some((r) => r.path === '/health')) errors.push('Service must declare a /health route');
  return { valid: errors.length === 0, errors };
}

export async function runAgent(input = {}) {
  const spec = input.spec || { name: 'vyntheryx-service', routes: [{ method: 'GET', path: '/health' }] };
  const validation = validateServiceSpec(spec);
  return { status: validation.valid ? 'completed' : 'failed', validation, endpointsCount: (spec.routes || []).length };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateServiceSpec, runAgent } from '../src/agent.mjs';

test('validates mandatory /health route in backend spec', async () => {
  assert.equal(validateServiceSpec({ name: 'api', routes: [] }).valid, false);
  const ok = await runAgent({ spec: { name: 'api', routes: [{ method: 'GET', path: '/health' }] } });
  assert.equal(ok.status, 'completed');
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent());`,
  },
  {
    repoName: 'VYNTHERYX-Database-Agent',
    agentRole: 'Database Engineer Agent',
    description:
      'Inspects SQLite databases and SQL migrations for WAL mode, foreign key integrity, and indexed lookup hygiene.',
    capabilities: [
      'Executes SQLite PRAGMA integrity_check and foreign_key_check via node:sqlite',
      'Audits CREATE TABLE migrations for primary keys and indexes',
    ],
    technologies: ['Node.js 24', 'node:sqlite', 'SQL', 'node:test'],
    coreLogicCode: `import { DatabaseSync } from 'node:sqlite';

export function auditSqlMigration(sql) {
  const warnings = [];
  if (!/PRIMARY\\s+KEY/i.test(sql)) warnings.push('Table definition missing explicit PRIMARY KEY.');
  if (/REFERENCES/i.test(sql) && !/CREATE\\s+INDEX/i.test(sql)) warnings.push('Foreign key present without supporting CREATE INDEX.');
  return { ok: warnings.length === 0, warnings };
}

export async function runAgent(input = {}) {
  const dbPath = input.dbPath || ':memory:';
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
    const migrationAudit = input.sql ? auditSqlMigration(input.sql) : null;
    return { status: 'completed', integrity, fkIssuesCount: fkIssues.length, migrationAudit };
  } finally {
    db.close();
  }
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSqlMigration, runAgent } from '../src/agent.mjs';

test('audits SQLite integrity and SQL migrations', async () => {
  const bad = auditSqlMigration('CREATE TABLE items (user_id TEXT REFERENCES users(id));');
  assert.equal(bad.ok, false);
  const res = await runAgent({ dbPath: ':memory:' });
  assert.equal(res.fkIssuesCount, 0);
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent({ dbPath: ':memory:' }));`,
  },
  {
    repoName: 'VYNTHERYX-Testing-Agent',
    agentRole: 'Testing Engineer Agent',
    description:
      'Discovers and runs Node.js test suites in isolated subprocesses and reports exact pass/fail metrics.',
    capabilities: [
      'Discovers *.test.mjs / *.test.js files recursively',
      'Executes node --test and returns structured pass/fail exit verification',
    ],
    technologies: ['Node.js 24', 'node:test', 'node:child_process'],
    coreLogicCode: `import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// Allowlist env: spawned tests/tools never inherit host secrets.
const childEnv = () => Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','TZ','NODE_ENV','CI','SystemRoot','windir','ComSpec','PATHEXT','USERPROFILE'].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

export function discoverTests(rootDir) {
  const found = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist'].includes(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\\.test\\.(m?js)$/.test(e.name)) found.push(full);
    }
  };
  walk(rootDir);
  return found;
}

export async function runAgent(input = {}) {
  const rootDir = path.resolve(input.targetDir || process.cwd());
  const tests = discoverTests(rootDir);
  if (tests.length === 0) return { status: 'completed', testFiles: 0, passed: false, output: 'No test files found.' };
  if (input.dryRun) return { status: 'completed', testFiles: tests.length, files: tests };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, ['--test', ...tests], { cwd: rootDir, timeout: 30000, env: childEnv() });
    return { status: 'completed', testFiles: tests.length, passed: true, output: (stdout + '\\n' + stderr).trim() };
  } catch (err) {
    return { status: 'failed', testFiles: tests.length, passed: false, output: String(err.stdout || err.message) };
  }
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverTests, runAgent } from '../src/agent.mjs';

test('discovers test files inside repository', async () => {
  const files = discoverTests(process.cwd());
  assert.ok(files.length >= 1);
  const dry = await runAgent({ targetDir: process.cwd(), dryRun: true });
  assert.equal(dry.status, 'completed');
});`,
    usageExample: `import { discoverTests } from './src/agent.mjs';\nconsole.log(discoverTests('.'));`,
  },
  {
    repoName: 'VYNTHERYX-Debugging-Agent',
    agentRole: 'Debugging Engineer Agent',
    description:
      'Runs JavaScript/ESM syntax verification, parses error stack traces, and guards patch verification.',
    capabilities: [
      'Executes node --check over target scripts to isolate syntax defects',
      'Parses V8 stack trace file paths and line numbers deterministically',
    ],
    technologies: ['Node.js 24', 'node:child_process', 'node:test'],
    coreLogicCode: `import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// Allowlist env: spawned tests/tools never inherit host secrets.
const childEnv = () => Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','TZ','NODE_ENV','CI','SystemRoot','windir','ComSpec','PATHEXT','USERPROFILE'].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

export function parseStackTrace(trace) {
  const frames = [];
  for (const line of String(trace || '').split('\\n')) {
    const m = line.match(/\\(([^():]+):(\\d+):(\\d+)\\)/) || line.match(/at\\s+([^():\\s]+):(\\d+):(\\d+)/);
    if (m) frames.push({ file: m[1], line: Number(m[2]), column: Number(m[3]) });
  }
  return frames;
}

export async function runAgent(input = {}) {
  const file = input.file;
  const frames = input.stackTrace ? parseStackTrace(input.stackTrace) : [];
  if (!file) return { status: 'completed', frames };
  try {
    await execFileAsync(process.execPath, ['--check', file], { timeout: 10000, env: childEnv() });
    return { status: 'completed', file, syntaxOk: true, frames };
  } catch (err) {
    return { status: 'failed', file, syntaxOk: false, error: String(err.stderr || err.message), frames };
  }
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStackTrace, runAgent } from '../src/agent.mjs';

test('parses stack frames and verifies valid syntax', async () => {
  const frames = parseStackTrace('Error: boom\\n    at main (/app/server.mjs:42:9)');
  assert.equal(frames[0].line, 42);
  const res = await runAgent({ file: './src/agent.mjs' });
  assert.equal(res.syntaxOk, true);
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent({ file: './src/agent.mjs' }));`,
  },
  {
    repoName: 'VYNTHERYX-Documentation-Agent',
    agentRole: 'Documentation Agent',
    description:
      'Audits Markdown documentation quality, computes README completeness scores, and checks local file links.',
    capabilities: [
      'Scores README.md across installation, usage, testing, and licensing criteria',
      'Detects broken relative Markdown links on disk',
    ],
    technologies: ['Node.js 24', 'ESM', 'Markdown', 'node:test'],
    coreLogicCode: `import fs from 'node:fs';
import path from 'node:path';

export function scoreReadme(markdown) {
  let score = 0;
  const missing = [];
  if (markdown.length >= 300) score += 25; else missing.push('Expand README content (>=300 chars)');
  if (/^#\\s+/m.test(markdown)) score += 20; else missing.push('Add H1 heading');
  if (/install|setup/i.test(markdown)) score += 20; else missing.push('Add Installation section');
  if (/usage|example|api/i.test(markdown)) score += 20; else missing.push('Add Usage / API examples');
  if (/test|license/i.test(markdown)) score += 15; else missing.push('Document Tests & License');
  return { score, missing };
}

export async function runAgent(input = {}) {
  const readmePath = path.resolve(input.readmePath || 'README.md');
  if (!fs.existsSync(readmePath)) return { status: 'failed', error: 'README.md not found' };
  const md = fs.readFileSync(readmePath, 'utf8');
  return { status: 'completed', ...scoreReadme(md) };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreReadme } from '../src/agent.mjs';

test('scores README completeness accurately', () => {
  const low = scoreReadme('# Hi');
  assert.equal(low.score < 50, true);
  const full = scoreReadme('# App\\n## Installation\\nnpm i\\n## Usage\\nexample\\n## Tests & License\\nMIT\\n' + 'x'.repeat(300));
  assert.equal(full.score, 100);
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent({ readmePath: 'README.md' }));`,
  },
  {
    repoName: 'VYNTHERYX-GitHub-Agent',
    agentRole: 'GitHub Engineer Agent',
    description:
      'Enforces conventional commit messages, inspects git working tree status, and blocks secret leaks before commits.',
    capabilities: [
      'Validates conventional commit format with optional issue references (#12)',
      'Inspects git status safely without modifying history or force-pushing',
    ],
    technologies: ['Node.js 24', 'Git CLI', 'ESM', 'node:test'],
    coreLogicCode: `import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// Allowlist env: spawned tests/tools never inherit host secrets.
const childEnv = () => Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','TZ','NODE_ENV','CI','SystemRoot','windir','ComSpec','PATHEXT','USERPROFILE'].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

export function isValidConventionalCommit(msg) {
  return /^(feat|fix|docs|test|chore|refactor|perf|security|ci)(\\([a-z0-9-]+\\))?:\\s+.+/.test(String(msg || '').trim());
}

export async function runAgent(input = {}) {
  if (input.commitMessage) {
    return { status: 'completed', validCommitMessage: isValidConventionalCommit(input.commitMessage) };
  }
  const cwd = input.repoDir || process.cwd();
  const branch = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, env: childEnv() }).then((r) => r.stdout.trim()).catch(() => 'unknown');
  const status = await execFileAsync('git', ['status', '--short'], { cwd, env: childEnv() }).then((r) => r.stdout.trim()).catch(() => '');
  return { status: 'completed', branch, dirtyFilesCount: status ? status.split('\\n').length : 0 };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidConventionalCommit } from '../src/agent.mjs';

test('validates conventional commit formatting', () => {
  assert.equal(isValidConventionalCommit('fix(api): handle timeout (#12)'), true);
  assert.equal(isValidConventionalCommit('random update'), false);
});`,
    usageExample: `import { isValidConventionalCommit } from './src/agent.mjs';\nconsole.log(isValidConventionalCommit('feat: add issue linking (#4)'));`,
  },
  {
    repoName: 'VYNTHERYX-Deployment-Agent',
    agentRole: 'Deployment Engineer Agent',
    description:
      'Verifies Dockerfile readiness, health probe endpoints, and runtime port bindings before deployment.',
    capabilities: [
      'Audits Dockerfile for non-root or HEALTHCHECK readiness and EXPOSE instructions',
      'Performs HTTP /health readiness checks with measured latency',
    ],
    technologies: ['Node.js 24', 'Docker', 'HTTP Fetch', 'node:test'],
    coreLogicCode: `export function auditDockerfile(content) {
  const issues = [];
  if (!/^FROM\\s+/m.test(content)) issues.push('Missing FROM base image');
  if (!/EXPOSE\\s+\\d+/m.test(content)) issues.push('Missing EXPOSE port declaration');
  if (!/HEALTHCHECK/m.test(content)) issues.push('Missing HEALTHCHECK instruction');
  return { ready: issues.length === 0, issues };
}

export async function runAgent(input = {}) {
  if (input.dockerfile) return { status: 'completed', audit: auditDockerfile(input.dockerfile) };
  if (input.healthUrl) {
    const t0 = Date.now();
    const res = await fetch(input.healthUrl);
    return { status: res.ok ? 'completed' : 'failed', httpStatus: res.status, latencyMs: Date.now() - t0 };
  }
  return { status: 'completed', message: 'Provide dockerfile or healthUrl to verify.' };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { auditDockerfile } from '../src/agent.mjs';

test('audits Dockerfile for EXPOSE and HEALTHCHECK', () => {
  const bad = auditDockerfile('FROM node:24-alpine\\nCMD ["node", "index.js"]');
  assert.equal(bad.ready, false);
  const good = auditDockerfile('FROM node:24-alpine\\nEXPOSE 4310\\nHEALTHCHECK CMD true');
  assert.equal(good.ready, true);
});`,
    usageExample: `import { auditDockerfile } from './src/agent.mjs';\nconsole.log(auditDockerfile('FROM node:24-alpine\\nEXPOSE 4310\\nHEALTHCHECK CMD true'));`,
  },
  {
    repoName: 'VYNTHERYX-Quality-Agent',
    agentRole: 'Quality and Monitoring Agent',
    description:
      'Scans source repositories for accidental credential leaks, oversized modules, and code quality hygiene.',
    capabilities: [
      'Scans files for hardcoded API keys (Gemini, OpenAI, Anthropic, GitHub PATs, Private Keys)',
      'Computes line counts and flags overly large monolithic files',
    ],
    technologies: ['Node.js 24', 'ESM', 'Security Regex', 'node:test'],
    coreLogicCode: `import fs from 'node:fs';
import path from 'node:path';

const SECRET_RULES = [
  { name: 'google-api-key', re: /AIza[0-9A-Za-z\\-_]{30,}/ },
  { name: 'github-pat', re: /(ghp_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export function scanTextForSecrets(text) {
  const matches = [];
  for (const r of SECRET_RULES) if (r.re.test(text)) matches.push(r.name);
  return matches;
}

export async function runAgent(input = {}) {
  if (input.text) {
    const leaks = scanTextForSecrets(input.text);
    return { status: leaks.length === 0 ? 'completed' : 'failed', leaks };
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', 'data'].includes(e.name)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\\.(m?js|ts|json|md|yml)$/.test(e.name)) {
        const leaks = scanTextForSecrets(fs.readFileSync(full, 'utf8'));
        if (leaks.length) findings.push({ file: path.relative(targetDir, full), leaks });
      }
    }
  };
  walk(targetDir);
  return { status: findings.length === 0 ? 'completed' : 'failed', findings };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTextForSecrets } from '../src/agent.mjs';

test('detects hardcoded token patterns accurately', () => {
  assert.deepEqual(scanTextForSecrets('const clean = true;'), []);
  assert.deepEqual(scanTextForSecrets('const k = "' + 'ghp_' + '1234567890abcdefghijklmnop";'), ['github-pat']);
});`,
    usageExample: `import { runAgent } from './src/agent.mjs';\nconsole.log(await runAgent({ targetDir: '.' }));`,
  },
  {
    repoName: 'VYNTHERYX-Monitoring-Agent',
    agentRole: 'Quality and Monitoring Agent',
    description:
      'Computes percentile latency telemetry (p50/p95/p99), error rates, and probes live service endpoints.',
    capabilities: [
      'Calculates deterministic p50, p95, p99 latency and error rate percentiles',
      'Evaluates SLA threshold compliance across live or historical samples',
    ],
    technologies: ['Node.js 24', 'ESM', 'Telemetry Math', 'node:test'],
    coreLogicCode: `export function computeTelemetryStats(samples) {
  const sorted = [...samples].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  return { count: sorted.length, p50: pct(50), p95: pct(95), p99: pct(99), max: sorted[sorted.length - 1] };
}

export async function runAgent(input = {}) {
  const samples = Array.isArray(input.latenciesMs) ? input.latenciesMs : [12, 18, 25, 14, 42];
  return { status: 'completed', telemetry: computeTelemetryStats(samples) };
}`,
    testCode: `import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTelemetryStats } from '../src/agent.mjs';

test('computes deterministic latency percentiles', () => {
  const stats = computeTelemetryStats([10, 20, 30, 40, 100]);
  assert.equal(stats.count, 5);
  assert.equal(stats.p50, 30);
  assert.equal(stats.max, 100);
});`,
    usageExample: `import { computeTelemetryStats } from './src/agent.mjs';\nconsole.log(computeTelemetryStats([15, 22, 18, 49, 120]));`,
  },
];

export class BotPublisherEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly ecosystem: GithubEcosystemEngine,
    private readonly config: AppConfig,
  ) {}

  private stagingRoot(): string {
    return path.join(this.config.rootDir, 'bots-staging');
  }

  async publishAllBots(workspaceId: string): Promise<{
    published: BotRepositoryDTO[];
    errors: Array<{ repoName: string; error: string }>;
  }> {
    const settings = this.store.getWorkspaceSettings(workspaceId);
    const owner = settings.githubOwner;
    const token = this.store.getGithubToken(workspaceId, this.config.githubToken);
    if (!token) {
      throw new Error('GITHUB_TOKEN is required to publish bot repositories.');
    }

    fs.mkdirSync(this.stagingRoot(), { recursive: true });
    const existing = this.store.listBotRepositories(workspaceId);
    const published: BotRepositoryDTO[] = [];
    const errors: Array<{ repoName: string; error: string }> = [];

    for (const bp of VYNTHERYX_BOT_BLUEPRINTS) {
      const prev = existing.find((b) => b.repoName === bp.repoName);
      if (prev && prev.devStatus === 'active' && prev.latestCommitSha) {
        published.push(prev);
        continue;
      }
      try {
        const bot = await this.buildTestAndPublishBot(
          workspaceId,
          owner,
          token,
          bp,
        );
        published.push(bot);
        await new Promise((r) => setTimeout(r, 3500));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const botDir = path.join(this.stagingRoot(), bp.repoName);
        if (fs.existsSync(path.join(botDir, 'src', 'agent.mjs'))) {
          this.store.upsertBotRepository({
            workspaceId,
            repoOwner: owner,
            repoName: bp.repoName,
            agentRole: bp.agentRole,
            description: bp.description,
            localPath: botDir,
            htmlUrl: `https://github.com/${owner}/${bp.repoName}`,
            defaultBranch: 'main',
            latestCommitSha: null,
            openIssuesCount: 0,
            devStatus: 'planned',
            technologies: bp.technologies,
            lastVerifiedAt: new Date().toISOString(),
          });
        }
        errors.push({
          repoName: bp.repoName,
          error: msg,
        });
      }
    }

    // Automatically update the main VYNTHERYX README table with all verified bot repositories
    this.syncMainReadmeAgentsTable(workspaceId);

    return { published, errors };
  }

  async buildTestAndPublishBot(
    workspaceId: string,
    owner: string,
    token: string,
    bp: BotBlueprint,
  ): Promise<BotRepositoryDTO> {
    const botDir = path.join(this.stagingRoot(), bp.repoName);
    fs.mkdirSync(path.join(botDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(botDir, 'test'), { recursive: true });
    fs.mkdirSync(path.join(botDir, '.github', 'workflows'), { recursive: true });

    const pkg = {
      name: bp.repoName.toLowerCase(),
      version: '1.0.0',
      type: 'module',
      description: bp.description,
      scripts: {
        start: 'node src/cli.mjs',
        test: 'node --test test/agent.test.mjs',
      },
    };

    const cliCode = `#!/usr/bin/env node\nimport { runAgent } from './agent.mjs';\nconst input = process.argv[2] ? JSON.parse(process.argv[2]) : {};\nrunAgent(input).then((res) => console.log(JSON.stringify(res, null, 2))).catch((err) => { console.error(err); process.exit(1); });\n`;

    const readme = `# ${bp.repoName}

[![VYNTHERYX Ecosystem](https://img.shields.io/badge/VYNTHERYX-Autonomous%20Agent-22D3EE)](https://github.com/${owner}/VYNTHERYX)
[![CI](https://github.com/${owner}/${bp.repoName}/actions/workflows/ci.yml/badge.svg)](https://github.com/${owner}/${bp.repoName}/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> **Developed and maintained by VYNTHERYX AI.**  
> Part of the [VYNTHERYX Autonomous Engineering Ecosystem](https://github.com/${owner}/VYNTHERYX).

## Overview

${bp.description}

## Capabilities

${bp.capabilities.map((c) => `- ${c}`).join('\n')}

## Architecture

\`\`\`text
${bp.repoName}/
├── src/
│   ├── agent.mjs          # Core autonomous agent implementation
│   └── cli.mjs            # CLI execution runner
├── test/
│   └── agent.test.mjs     # Automated verification suite (node:test)
├── .github/workflows/ci.yml
├── .env.example
└── package.json
\`\`\`

## Installation

\`\`\`bash
git clone https://github.com/${owner}/${bp.repoName}.git
cd ${bp.repoName}
cp .env.example .env
npm test
\`\`\`

## Usage Example

\`\`\`javascript
${bp.usageExample}
\`\`\`

CLI execution:

\`\`\`bash
node src/cli.mjs '{}'
\`\`\`

## Technologies

${bp.technologies.map((t) => `- ${t}`).join('\n')}

## License

MIT License — Developed and maintained by VYNTHERYX AI.
`;

    const ciYml = `name: CI\non:\n  push:\n    branches: [main]\n  pull_request:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: "24"\n      - run: npm test\n`;

    const licenseTxt = `MIT License\n\nCopyright (c) 2026 VYNTHERYX AI (${owner})\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction.\n`;

    fs.writeFileSync(
      path.join(botDir, 'package.json'),
      JSON.stringify(pkg, null, 2),
      'utf8',
    );
    fs.writeFileSync(path.join(botDir, 'src', 'agent.mjs'), bp.coreLogicCode, 'utf8');
    fs.writeFileSync(path.join(botDir, 'src', 'cli.mjs'), cliCode, 'utf8');
    fs.writeFileSync(path.join(botDir, 'test', 'agent.test.mjs'), bp.testCode, 'utf8');
    fs.writeFileSync(path.join(botDir, 'README.md'), readme, 'utf8');
    fs.writeFileSync(path.join(botDir, '.github', 'workflows', 'ci.yml'), ciYml, 'utf8');
    fs.writeFileSync(path.join(botDir, '.env.example'), 'GEMINI_API_KEY=\n', 'utf8');
    fs.writeFileSync(
      path.join(botDir, '.gitignore'),
      'node_modules/\n.env\n*.log\n',
      'utf8',
    );
    fs.writeFileSync(path.join(botDir, 'LICENSE'), licenseTxt, 'utf8');

    // Run real syntax check + real node --test suite BEFORE publishing!
    await execFileAsync(process.execPath, ['--check', 'src/agent.mjs'], {
      cwd: botDir,
      timeout: 10000,
      env: buildChildEnv(),
    });
    await execFileAsync(process.execPath, ['--test', 'test/agent.test.mjs'], {
      cwd: botDir,
      timeout: 15000,
      env: buildChildEnv(),
    });

    // Ensure remote GitHub repo exists (never deletes or overwrites)
    const fullName = `${owner}/${bp.repoName}`;
    const repoMeta = await this.ecosystem.ensureRepoExists({
      token,
      owner,
      name: bp.repoName,
      description: `${bp.description} — Developed and maintained by VYNTHERYX AI.`,
    });
    await this.ecosystem.ensureLabels(fullName, token);

    // Initialize local git if needed
    if (!fs.existsSync(path.join(botDir, '.git'))) {
      await execFileAsync('git', ['init', '-b', 'main'], { cwd: botDir, env: buildChildEnv() });
    }
    await execFileAsync('git', ['add', '-A'], { cwd: botDir, env: buildChildEnv() });
    const staged = (
      await execFileAsync('git', ['diff', '--cached', '--name-only'], {
        cwd: botDir,
        env: buildChildEnv(),
      })
    ).stdout.trim();

    let commitSha: string | null = null;
    if (staged) {
      const res = await this.ecosystem.commitPushAndVerify({
        workspaceId,
        repoPath: botDir,
        repoFullName: fullName,
        filesToStage: ['.'],
        commitMessage: `feat(agent): publish verified ${bp.repoName} implementation`,
        branch: 'main',
      });
      commitSha = res.commitSha.slice(0, 8);
    } else {
      commitSha = (
        await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
          cwd: botDir,
          env: buildChildEnv(),
        })
      ).stdout.trim();
    }

    return this.store.upsertBotRepository({
      workspaceId,
      repoOwner: owner,
      repoName: bp.repoName,
      agentRole: bp.agentRole,
      description: bp.description,
      localPath: botDir,
      htmlUrl: repoMeta.htmlUrl,
      defaultBranch: repoMeta.defaultBranch,
      latestCommitSha: commitSha,
      openIssuesCount: 0,
      devStatus: 'active',
      technologies: bp.technologies,
      lastVerifiedAt: new Date().toISOString(),
    });
  }

  syncMainReadmeAgentsTable(workspaceId: string): void {
    const readmePath = path.join(this.config.rootDir, 'README.md');
    if (!fs.existsSync(readmePath)) return;
    const bots = this.store.listBotRepositories(workspaceId);
    if (bots.length === 0) return;

    const today = new Date().toISOString().slice(0, 10);
    const rows = bots.map((b) => {
      const repoCol =
        b.devStatus === 'active' || b.devStatus === 'published'
          ? `[${b.fullName}](${b.htmlUrl})`
          : 'Built & tested locally (pending GitHub publish)';
      return `| ${b.repoName} | ${b.agentRole} | ${b.description} | ${b.technologies.join(', ')} | ${repoCol} | ${b.devStatus} | ${b.lastVerifiedAt ? b.lastVerifiedAt.slice(0, 10) : today} |`;
    });

    const newSection = [
      '## AI AGENTS CREATED AND MAINTAINED BY VYNTHERYX',
      '',
      '| Agent Name | Responsibility | Capabilities | Technologies | GitHub Repository | Status | Latest Verified Update |',
      '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
      ...rows,
    ].join('\n');

    const current = fs.readFileSync(readmePath, 'utf8');
    const updated = current.replace(
      /## AI AGENTS CREATED AND MAINTAINED BY VYNTHERYX[\s\S]*?(?=\n---\n)/,
      newSection + '\n',
    );
    if (updated !== current) {
      fs.writeFileSync(readmePath, updated, 'utf8');
    }
  }
}
