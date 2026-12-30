import net from 'node:net';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixRefusalOnly } from '../../_shared/autofix.mjs';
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
    const parsed = new URL(input.url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP/HTTPS allowed');
    if (isPrivateHost(parsed.hostname)) throw new Error('Blocked private or loopback host: ' + parsed.hostname);
    const res = await fetch(parsed.toString(), { headers: { 'User-Agent': 'VYNTHERYX-Research-Agent/1.0' } });
    const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      status: 'completed', url: parsed.toString(), httpStatus: res.status,
      excerpt: text.slice(0, 1200), keywords: extractKeywords(text),
      analysis: analyzeCorpus({ topic: input.topic || '', sources: [{ source: parsed.toString(), text }] }),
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
  if (input.fix) result.fix = autofixRefusalOnly('research-agent', uncertainties);
  return result;
}
