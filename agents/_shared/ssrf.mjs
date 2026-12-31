import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * SSRF gate shared by agents that fetch caller-supplied URLs. Mirrors
 * apps/api/src/security/ssrf.ts: literal host check PLUS DNS resolution
 * (every resolved address must be public), per-redirect revalidation,
 * and a streaming body cap. Residual risk: fetch re-resolves
 * (DNS-rebinding TOCTOU) — defence-in-depth, not a complete boundary.
 */
export function isBlockedIpAddress(address) {
  const ip = String(address).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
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
  let addr = ip;
  const mapped = addr.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIpAddress(mapped[1]);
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
  if (g.every((x) => x === 0)) return true;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  if (g[0] === 0x64 && g[1] === 0xff9b) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  if ((g[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIP(h)) return isBlockedIpAddress(h);
  return false;
}

export async function assertPublicWebUrl(rawUrl, resolve) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Blocked URL with embedded credentials');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isPrivateHost(host)) {
    throw new Error('Blocked private or loopback host: ' + host);
  }
  if (!net.isIP(host)) {
    const lookup = resolve || ((h) => dns.lookup(h, { all: true, verbatim: true }));
    let addresses;
    try {
      addresses = await lookup(host);
    } catch {
      throw new Error('Blocked unresolvable host: ' + host);
    }
    if (!addresses.length || addresses.some((a) => isBlockedIpAddress(a.address))) {
      throw new Error('Blocked host resolving to private or reserved address: ' + host);
    }
  }
  return parsed;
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

export async function fetchPublicUrl(rawUrl, init = {}, deps = {}) {
  const doFetch = deps.fetchFn || fetch;
  const maxRedirects = deps.maxRedirects ?? 3;
  let current = await assertPublicWebUrl(rawUrl, deps.resolve);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await doFetch(current.toString(), { ...init, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(res.status)) return { res, url: current };
    const location = res.headers.get('location');
    if (!location) return { res, url: current };
    await res.body?.cancel().catch(() => undefined);
    if (hop === maxRedirects) throw new Error('Blocked: too many redirects');
    current = await assertPublicWebUrl(new URL(location, current).toString(), deps.resolve);
  }
  throw new Error('Fetch failed');
}

/** Compat aliases (P0 slice naming) over the same gate. */
export const isPrivateAddress = isBlockedIpAddress;
export async function assertPublicHttpUrl(rawUrl, { lookup } = {}) {
  return assertPublicWebUrl(rawUrl, lookup ? (h) => lookup(h, { all: true, verbatim: true }) : undefined);
}
export async function fetchPublicText(rawUrl, { lookup, fetchImpl, maxBytes = 1024 * 1024, timeoutMs = 10000 } = {}) {
  const { res, url } = await fetchPublicUrl(rawUrl, {
    headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' },
    signal: AbortSignal.timeout(timeoutMs),
  }, {
    resolve: lookup ? (h) => lookup(h, { all: true, verbatim: true }) : undefined,
    fetchFn: fetchImpl,
  });
  const { text, truncated } = await readResponseTextCapped(res, maxBytes);
  if (truncated) throw new Error('Response too large');
  return { url: url.toString(), status: res.status, text };
}
