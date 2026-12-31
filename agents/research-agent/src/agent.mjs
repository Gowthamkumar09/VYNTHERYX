import net from 'node:net';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { researchRemediation } from '../../_shared/remediation.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

import dns from 'node:dns/promises';

export function isPrivateAddress(address) {
  const h = String(address || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(h)) {
    const [a, b, c] = h.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2))))
      || (a === 198 && ((b === 18 || b === 19) || (b === 51 && c === 100)))
      || (a === 203 && b === 0 && c === 113) || a >= 224;
  }
  if (net.isIPv6(h)) {
    if (h === '::' || h === '::1') return true;
    const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    const first = parseInt(h.split(':')[0] || '0', 16);
    // fe80::/10 link-local, fc00::/7 unique-local, ff00::/8 multicast
    if ((first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00 || (first & 0xff00) === 0xff00) return true;
    if (h.startsWith('2001:db8:') || h === '2001:db8::') return true;
    return false;
  }
  return true; // unparseable address: fail closed
}

export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIP(h)) return isPrivateAddress(h);
  return false;
}

/** SSRF guard: literal host + every DNS-resolved address must be public. */
export async function assertPublicHttpUrl(rawUrl, { lookup = dns.lookup } = {}) {
  const parsed = new URL(rawUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP/HTTPS allowed');
  if (parsed.username || parsed.password) throw new Error('URLs with credentials are blocked');
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isPrivateHost(host)) throw new Error('Blocked private or loopback host: ' + parsed.hostname);
  if (!net.isIP(host)) {
    const records = await lookup(host, { all: true, verbatim: true });
    if (!records.length || records.some((r) => isPrivateAddress(r.address))) {
      throw new Error('Blocked host resolving to private address: ' + parsed.hostname);
    }
  }
  return parsed;
}

/** Fetch with per-redirect SSRF revalidation, timeout and size cap.
 *  Residual risk: DNS rebinding TOCTOU between lookup and connect is not
 *  fully eliminated without IP-pinned connections — documented honestly. */
export async function fetchPublicText(rawUrl, { lookup, fetchImpl = fetch, maxBytes = 1024 * 1024, timeoutMs = 10000 } = {}) {
  let current = String(rawUrl);
  for (let hop = 0; hop <= 3; hop++) {
    const parsed = await assertPublicHttpUrl(current, { lookup });
    const res = await fetchImpl(parsed.toString(), {
      headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location || hop === 3) throw new Error('Too many redirects');
      current = new URL(location, parsed).toString();
      continue;
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) throw new Error('Response too large');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('Response too large');
    return { url: parsed.toString(), status: res.status, text: buf.toString('utf8') };
  }
  throw new Error('Too many redirects');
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

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'have', 'has', 'will', 'can', 'not', 'but', 'all', 'any', 'its', 'it', 'is', 'in', 'on', 'of', 'to', 'a', 'an', 'or', 'as', 'at', 'by', 'be', 'we', 'you', 'they', 'their', 'than', 'then', 'when', 'which', 'while', 'about', 'over', 'under', 'more', 'most', 'other', 'some', 'such', 'only', 'also', 'each', 'per', 'via']);

export function tokenize(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/).filter((w) => w.length >= 3 && !STOP.has(w));
}

/**
 * Corpus analysis over real supplied sources (strings or {source|title, text}).
 * Reports term frequency + document frequency, which topic terms the corpus
 * does NOT cover (coverage gaps), and extractive key sentences — each quoted
 * verbatim with the source it came from, never paraphrased or invented.
 */
export function analyzeCorpus({ topic = '', corpus = '', sources = [] } = {}, { topTerms = 15, keySentenceLimit = 5 } = {}) {
  const docs = [];
  for (const s of sources || []) {
    if (typeof s === 'string' && s.trim()) docs.push({ source: `source-${docs.length + 1}`, text: s });
    else if (s && typeof s.text === 'string' && s.text.trim()) {
      docs.push({ source: String(s.source || s.title || s.url || `source-${docs.length + 1}`), text: s.text });
    }
  }
  if (corpus && String(corpus).trim()) docs.push({ source: 'corpus', text: String(corpus) });

  const tf = new Map();
  const df = new Map();
  let totalTokens = 0;
  for (const doc of docs) {
    const tokens = tokenize(doc.text);
    totalTokens += tokens.length;
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of new Set(tokens)) df.set(t, (df.get(t) || 0) + 1);
  }
  const termFrequency = [...tf.entries()]
    .map(([term, count]) => ({
      term,
      count,
      documentFrequency: df.get(term) || 0,
      frequency: totalTokens ? Number((count / totalTokens).toFixed(4)) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, topTerms);

  const topicTerms = [...new Set(tokenize(topic))];
  const coveredTerms = topicTerms.filter((t) => tf.has(t));
  const coverageGaps = topicTerms.filter((t) => !tf.has(t));

  const sentences = [];
  for (const doc of docs) {
    for (const raw of doc.text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)) {
      const sentence = raw.trim();
      const tokens = tokenize(sentence);
      if (tokens.length < 5) continue;
      // Extractive score: summed corpus term frequency, length-normalized,
      // with a bonus for sentences that mention topic terms.
      const base = tokens.reduce((sum, t) => sum + (tf.get(t) || 0), 0) / Math.sqrt(tokens.length);
      const topicHits = tokens.filter((t) => topicTerms.includes(t)).length;
      sentences.push({ sentence, source: doc.source, score: Number((base + topicHits * 2).toFixed(2)) });
    }
  }
  sentences.sort((a, b) => b.score - a.score);
  const keySentences = [];
  const seenSentences = new Set();
  for (const s of sentences) {
    if (seenSentences.has(s.sentence)) continue;
    seenSentences.add(s.sentence);
    keySentences.push(s);
    if (keySentences.length >= keySentenceLimit) break;
  }

  return {
    documents: docs.length,
    totalTokens,
    vocabularySize: tf.size,
    termFrequency,
    topicTerms,
    coveredTerms,
    coverageGaps,
    coverageRatio: topicTerms.length ? Number((coveredTerms.length / topicTerms.length).toFixed(3)) : null,
    keySentences,
  };
}

export async function runAgent(input = {}) {
  const topic = String(input.topic || input.url || '');
  if (input.url) {
    const fetched = await fetchPublicText(input.url, { lookup: input._lookup, fetchImpl: input._fetch });
    const text = fetched.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      status: 'completed', url: fetched.url, httpStatus: fetched.status,
      excerpt: text.slice(0, 1200), keywords: extractKeywords(text),
      analysis: analyzeCorpus({ topic: input.topic || '', sources: [{ source: fetched.url, text }] }),
    };
  }
  const hasCorpus = Boolean(input.corpus) || (Array.isArray(input.sources) && input.sources.length > 0);
  const analysis = hasCorpus
    ? analyzeCorpus({ topic, corpus: input.corpus || '', sources: input.sources || [] })
    : null;
  const uncertainties = [];
  if (!hasCorpus) uncertainties.push('Provide URL or corpus for empirical extraction');
  else if (analysis.coverageGaps.length) {
    uncertainties.push(`Corpus does not cover topic term(s): ${analysis.coverageGaps.join(', ')}`);
  }
  const result = { status: 'completed', topic, keywords: extractKeywords(input.corpus || topic), analysis, uncertainties };
  if (input.fix) result.fix = researchRemediation(analysis, topic);
  return result;
}
