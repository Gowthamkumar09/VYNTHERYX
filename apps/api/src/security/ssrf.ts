import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

/**
 * Shared SSRF gate for every server-side fetch of a caller/operator
 * supplied URL (web_fetch, deploy webhooks). Literal host check PLUS DNS
 * resolution, redirect revalidation, and a streaming body cap.
 *
 * DNS-rebinding defence: the default fetchPublicUrl path does NOT hand
 * the hostname back to global fetch (which would re-resolve and could
 * receive a different, private answer on the second lookup). It
 * resolves once per hop, validates every address, then connects with
 * node:http/https using a custom `lookup` that can only return those
 * validated addresses. The request keeps the original hostname for the
 * Host header and, on HTTPS, as TLS `servername`, so SNI and
 * certificate hostname verification still check the name the caller
 * asked for — only the dialled IP is pinned.
 */

/** True for loopback/private/link-local/reserved/documentation/multicast IPs. */
export function isBlockedIpAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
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
  // Normalize a dotted-quad tail (::ffff:127.0.0.1) to hex groups, then
  // expand :: so range checks see the real leading groups.
  let addr = ip;
  if (addr.includes('.')) {
    const last = addr.slice(addr.lastIndexOf(':') + 1);
    if (net.isIPv4(last)) {
      const [a, b, c, d] = last.split('.').map(Number);
      addr = `${addr.slice(0, addr.lastIndexOf(':') + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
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
  // address by the IPv4 deny rules, never the IPv6 spelling. (This also
  // covers :: and ::1, whose embedded forms are 0.0.0.0 / 0.0.0.1.)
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

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (lower === 'localhost' || lower.endsWith('.localhost') ||
      lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  if (net.isIP(lower)) return isBlockedIpAddress(lower);
  return false;
}

export type HostResolver = (hostname: string) => Promise<Array<{ address: string }>>;

/** One DNS answer that passed the public-address check. */
export interface ValidatedAddress {
  address: string;
  family: 4 | 6;
}

const defaultResolve: HostResolver = async (h) =>
  dns.lookup(h, { all: true, verbatim: true });

/**
 * Validate a URL and return it with the exact addresses it may be
 * dialled on. Every resolved address must be public (a name answering
 * with a mix of public + private is refused outright, so a pinned
 * connection can never be steered to the private one). Literal IPs are
 * their own single validated address.
 */
async function validatePublicWebUrl(
  rawUrl: string,
  resolve: HostResolver = defaultResolve,
): Promise<{ url: URL; addresses: ValidatedAddress[] }> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refused to fetch URL with embedded credentials.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isPrivateOrBlockedHost(host)) {
    throw new Error(`Refused to fetch private or loopback host: ${host}`);
  }
  if (net.isIP(host)) {
    return {
      url: parsed,
      addresses: [{ address: host, family: net.isIPv6(host) ? 6 : 4 }],
    };
  }
  let answers: Array<{ address: string }>;
  try {
    answers = await resolve(host);
  } catch {
    throw new Error(`Refused to fetch unresolvable host: ${host}`);
  }
  if (answers.length === 0 || answers.some((a) => isBlockedIpAddress(a.address))) {
    throw new Error(`Refused to fetch host resolving to private or reserved address: ${host}`);
  }
  const seen = new Set<string>();
  const addresses: ValidatedAddress[] = [];
  for (const a of answers) {
    if (seen.has(a.address)) continue;
    seen.add(a.address);
    addresses.push({ address: a.address, family: net.isIPv6(a.address) ? 6 : 4 });
  }
  return { url: parsed, addresses };
}

/**
 * SSRF gate for web_fetch: literal host check PLUS DNS resolution — every
 * resolved address must be public, so a public name pointing at
 * 127.0.0.1/169.254.169.254/fe80::… is refused.
 *
 * NOTE: this only validates; it does not pin. A caller that then hands
 * the URL to global fetch re-resolves and reopens the rebinding window.
 * Prefer fetchPublicUrl, whose default path dials only the validated
 * addresses.
 */
export async function assertPublicWebUrl(
  rawUrl: string,
  resolve: HostResolver = defaultResolve,
): Promise<URL> {
  return (await validatePublicWebUrl(rawUrl, resolve)).url;
}


/**
 * Read a response body with a hard byte cap enforced WHILE streaming:
 * the reader is cancelled as soon as the cap is exceeded, so a hostile
 * or broken endpoint cannot exhaust memory with an unbounded body
 * (the old `await res.text()` buffered everything before slicing).
 */
export async function readResponseTextCapped(
  res: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean; bytesRead: number }> {
  if (!res.body) return { text: '', truncated: false, bytesRead: 0 };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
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
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { text: buf.toString('utf8'), truncated, bytesRead: total };
}

/**
 * Build node:http/https request options that dial ONLY `addresses`
 * (already validated public) while keeping the URL hostname for the
 * Host header and TLS SNI / certificate verification. Exported for
 * unit tests; callers must pass addresses that passed validation —
 * this helper itself performs no SSRF check.
 */
export function buildPinnedRequestOptions(
  url: URL,
  addresses: ValidatedAddress[],
  init: RequestInit = {},
): https.RequestOptions {
  if (addresses.length === 0) throw new Error('No validated addresses to pin.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const headers = new Headers(init.headers);
  // A caller-supplied Host could disagree with the TLS-verified name;
  // let Node derive it from the URL hostname instead.
  headers.delete('host');
  if (!headers.has('accept-encoding')) {
    headers.set('accept-encoding', 'gzip, deflate, br');
  }
  const headerRecord: Record<string, string> = {};
  headers.forEach((value, key) => { headerRecord[key] = value; });

  // The whole point: whatever hostname Node asks about, the only
  // answers it can ever get are the validated ones from this hop.
  // There is no second DNS lookup for an attacker to rebind.
  const lookup = ((
    _hostname: string,
    options: unknown,
    callback?: unknown,
  ) => {
    const cb = (typeof options === 'function' ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | ValidatedAddress[],
      family?: number,
    ) => void;
    const all = typeof options === 'object' && options !== null &&
      (options as { all?: boolean }).all === true;
    if (all) cb(null, addresses.map((a) => ({ ...a })));
    else cb(null, addresses[0].address, addresses[0].family);
  }) as net.LookupFunction;

  const options: https.RequestOptions = {
    protocol: url.protocol,
    hostname: host,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    path: `${url.pathname || '/'}${url.search}`,
    method: (init.method ?? 'GET').toUpperCase(),
    headers: headerRecord,
    lookup,
    // No socket pooling: a pooled socket to this hostname from an
    // earlier request must never be reused for a differently-pinned hop.
    agent: false,
  };
  if (url.protocol === 'https:' && !net.isIP(host)) {
    // SNI + certificate hostname verification use the DNS name, not
    // the pinned IP. (For IP-literal hosts Node verifies against the
    // IP SAN via `hostname`, and SNI must not carry an IP.)
    options.servername = host;
  }
  return options;
}

async function serializeBody(
  url: URL,
  init: RequestInit,
  headers: Record<string, string>,
): Promise<Buffer | undefined> {
  const body = init.body;
  if (body === null || body === undefined) return undefined;
  const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof URLSearchParams) {
    if (!hasContentType) headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    return Buffer.from(body.toString(), 'utf8');
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    if (!hasContentType && body.type) headers['content-type'] = body.type;
    return Buffer.from(await body.arrayBuffer());
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // Let the platform serialize multipart (boundary included), then
    // send the exact bytes over the pinned connection.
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
 * One pinned request (no redirects). Exported for tests and for
 * callers that already hold validated addresses: `addresses` MUST
 * have passed the public-address validation above — this function
 * dials exactly what it is given and performs no SSRF check itself.
 * Prefer fetchPublicUrl unless you are testing the transport.
 */
export async function pinnedRequest(
  url: URL,
  addresses: ValidatedAddress[],
  init: RequestInit,
  timeoutMs?: number,
): Promise<Response> {
  const options = buildPinnedRequestOptions(url, addresses, init);
  const headers = options.headers as Record<string, string>;
  const body = await serializeBody(url, init, headers);
  const method = options.method ?? 'GET';
  if (body !== undefined) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
      headers['content-length'] = String(body.byteLength);
    }
  } else if (['POST', 'PUT', 'PATCH'].includes(method) &&
      !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['content-length'] = '0';
  }

  const signal = init.signal ?? undefined;
  if (signal?.aborted) throw signal.reason ?? new Error('Fetch aborted.');

  const transport = url.protocol === 'https:' ? https : http;
  return new Promise<Response>((resolvePromise, rejectPromise) => {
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

      // Null-body statuses / HEAD: Response rejects a body for these.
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
        rejectPromise(new Error(`Refused fetch: unsupported HTTP status ${status}.`));
        return;
      }

      // Global fetch transparently decodes content-encoding; the raw
      // http client does not, so decode here or web_fetch would hand
      // callers gzip bytes. Streaming is preserved (pipe, no buffer),
      // so readResponseTextCapped still caps while streaming.
      const encoding = (res.headers['content-encoding'] ?? '').toLowerCase();
      let stream: Readable = res;
      if (encoding.includes('gzip')) stream = res.pipe(zlib.createGunzip());
      else if (encoding.includes('br')) stream = res.pipe(zlib.createBrotliDecompress());
      else if (encoding.includes('deflate')) stream = res.pipe(zlib.createInflate());
      if (stream !== res) {
        responseHeaders.delete('content-encoding');
        responseHeaders.delete('content-length');
      }
      responseHeaders.delete('transfer-encoding');

      resolvePromise(new Response(
        Readable.toWeb(stream) as ReadableStream<Uint8Array>,
        { status, statusText: res.statusMessage, headers: responseHeaders },
      ));
    });

    if (timeoutMs !== undefined && timeoutMs > 0) {
      // Socket inactivity timeout; callers wanting a total deadline
      // pass AbortSignal.timeout(...) as `signal` (all current callers do).
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Fetch timed out after ${timeoutMs}ms of inactivity.`));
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
function redirectInit(
  init: RequestInit,
  status: number,
  from: URL,
  to: URL,
): RequestInit {
  const next: RequestInit = { ...init };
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

export interface PublicFetchDeps {
  resolve?: HostResolver;
  /**
   * Test seam: replaces the whole transport. WARNING: an injected
   * fetchFn re-resolves DNS itself, so it bypasses address pinning —
   * production callers must leave this unset.
   */
  fetchFn?: typeof fetch;
  /**
   * Test seam: replaces only the pinned transport and receives the
   * validated addresses for the hop. A correct implementation dials
   * only those addresses (the default does, via custom lookup).
   */
  requestFn?: (
    url: URL,
    init: RequestInit,
    addresses: ValidatedAddress[],
  ) => Promise<Response>;
  maxRedirects?: number;
  /** Socket inactivity timeout for the pinned path (ms). */
  timeoutMs?: number;
}

/**
 * Fetch a public URL with per-hop SSRF revalidation (manual redirects,
 * max 3 by default). Each hop is resolved once, every answer validated
 * public, and the connection pinned to those answers (see file header)
 * — a resolver that answers public first and private second (rebinding)
 * never gets asked the second time for that hop, and a redirect hop is
 * resolved/validated/pinned afresh. Returns the final response + URL;
 * the caller caps the body with readResponseTextCapped.
 */
export async function fetchPublicUrl(
  rawUrl: string,
  init: RequestInit = {},
  deps: PublicFetchDeps = {},
): Promise<{ res: Response; url: URL }> {
  const maxRedirects = deps.maxRedirects ?? 3;
  let currentRaw = rawUrl;
  let currentInit: RequestInit = { ...init };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url: current, addresses } = await validatePublicWebUrl(
      currentRaw,
      deps.resolve,
    );
    const res = deps.fetchFn
      ? await deps.fetchFn(current.toString(), { ...currentInit, redirect: 'manual' })
      : deps.requestFn
        ? await deps.requestFn(current, currentInit, addresses)
        : await pinnedRequest(current, addresses, currentInit, deps.timeoutMs);
    if (![301, 302, 303, 307, 308].includes(res.status)) {
      return { res, url: current };
    }
    const location = res.headers.get('location');
    if (!location) return { res, url: current };
    // Drain/cancel the redirect body so the socket is released.
    await res.body?.cancel().catch(() => undefined);
    if (hop === maxRedirects) {
      throw new Error('Refused to fetch: too many redirects.');
    }
    const next = new URL(location, current);
    currentInit = redirectInit(currentInit, res.status, current, next);
    currentRaw = next.toString();
  }
  throw new Error('Fetch failed.');
}
