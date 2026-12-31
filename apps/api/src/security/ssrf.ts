import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Shared SSRF gate for every server-side fetch of a caller/operator
 * supplied URL (web_fetch, deploy webhooks). Literal host check PLUS DNS
 * resolution, redirect revalidation, and a streaming body cap.
 * Residual risk: fetch re-resolves (DNS-rebinding TOCTOU); pinning the
 * IP would break TLS SNI, so this is defence-in-depth, not a complete
 * boundary.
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
  // Expand :: so range checks see the real leading groups; unwrap
  // IPv4-mapped/compatible forms (::ffff:127.0.0.1) to the IPv4 check.
  let addr = ip;
  const mapped = addr.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIpAddress(mapped[1]);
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
  if (g.every((x) => x === 0)) return true; // :: unspecified
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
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

/**
 * SSRF gate for web_fetch: literal host check PLUS DNS resolution — every
 * resolved address must be public, so a public name pointing at
 * 127.0.0.1/169.254.169.254/fe80::… is refused. Residual risk: fetch
 * re-resolves (DNS-rebinding TOCTOU); pinning the IP would break TLS SNI,
 * so this is defence-in-depth, not a complete boundary.
 */
export async function assertPublicWebUrl(
  rawUrl: string,
  resolve: HostResolver = async (h) => dns.lookup(h, { all: true, verbatim: true }),
): Promise<URL> {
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
  if (!net.isIP(host)) {
    let addresses: Array<{ address: string }>;
    try {
      addresses = await resolve(host);
    } catch {
      throw new Error(`Refused to fetch unresolvable host: ${host}`);
    }
    if (addresses.length === 0 || addresses.some((a) => isBlockedIpAddress(a.address))) {
      throw new Error(`Refused to fetch host resolving to private or reserved address: ${host}`);
    }
  }
  return parsed;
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

export interface PublicFetchDeps {
  resolve?: HostResolver;
  fetchFn?: typeof fetch;
  maxRedirects?: number;
}

/**
 * Fetch a public URL with per-hop SSRF revalidation (manual redirects,
 * max 3 by default). Returns the final response + URL; the caller caps
 * the body with readResponseTextCapped.
 */
export async function fetchPublicUrl(
  rawUrl: string,
  init: RequestInit = {},
  deps: PublicFetchDeps = {},
): Promise<{ res: Response; url: URL }> {
  const doFetch = deps.fetchFn ?? fetch;
  const maxRedirects = deps.maxRedirects ?? 3;
  let current = await assertPublicWebUrl(rawUrl, deps.resolve);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await doFetch(current.toString(), {
      ...init,
      redirect: 'manual',
    });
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
    current = await assertPublicWebUrl(
      new URL(location, current).toString(),
      deps.resolve,
    );
  }
  throw new Error('Fetch failed.');
}
