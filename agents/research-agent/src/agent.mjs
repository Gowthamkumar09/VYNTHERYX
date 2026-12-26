import net from 'node:net';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(h) || h.endsWith('.local')) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return true;
  }
  return false;
}

export function extractKeywords(text, limit = 8) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'have', 'has']);
  const counts = new Map();
  for (const w of String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (w.length < 3 || stop.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

export async function runAgent(input = {}) {
  const topic = String(input.topic || input.url || 'Distributed AI Systems');
  if (input.url) {
    const parsed = new URL(input.url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP/HTTPS allowed');
    if (isPrivateHost(parsed.hostname)) throw new Error('Blocked private or loopback host: ' + parsed.hostname);
    const res = await fetch(parsed.toString(), { headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' } });
    const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { status: 'completed', url: parsed.toString(), httpStatus: res.status, excerpt: text.slice(0, 1200), keywords: extractKeywords(text) };
  }
  return { status: 'completed', topic, keywords: extractKeywords(input.corpus || topic), uncertainties: input.corpus ? [] : ['Provide URL or corpus for empirical extraction'] };
}
