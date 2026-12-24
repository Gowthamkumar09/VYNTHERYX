import { GoogleGenAI } from '@google/genai';
import type { ModelGateway } from './gateway.js';

const LOCAL_DIM = 192;

/**
 * Deterministic hashed token + bigram vector for zero-dependency semantic similarity
 * when no remote embedding model is configured or reachable.
 */
export function computeLocalVector(text: string): number[] {
  const vec = new Float64Array(LOCAL_DIM);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const features: string[] = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const feat of features) {
    let h = 2166136261;
    for (let i = 0; i < feat.length; i++) {
      h ^= feat.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % LOCAL_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  let norm = 0;
  for (let i = 0; i < LOCAL_DIM; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class EmbeddingService {
  constructor(private readonly gateway: ModelGateway) {}

  async embed(text: string): Promise<{
    vector: number[];
    model: string;
  }> {
    try {
      const provider = this.gateway.resolveProvider();
      if (provider.type === 'gemini' && provider.apiKey) {
        const ai = new GoogleGenAI({ apiKey: provider.apiKey });
        const res = await ai.models.embedContent({
          model: 'gemini-embedding-001',
          contents: text.slice(0, 8000),
        });
        const values = res.embeddings?.[0]?.values;
        if (values && values.length > 0) {
          return { vector: values, model: 'gemini-embedding-001' };
        }
      } else if (provider.type === 'openai' && provider.apiKey) {
        const base = (provider.baseUrl || 'https://api.openai.com/v1').replace(
          /\/+$/,
          '',
        );
        const res = await fetch(`${base}/embeddings`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
          },
          body: JSON.stringify({
            model: 'text-embedding-3-small',
            input: text.slice(0, 8000),
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: Array<{ embedding?: number[] }>;
          };
          const vec = json.data?.[0]?.embedding;
          if (vec && vec.length > 0) {
            return { vector: vec, model: 'text-embedding-3-small' };
          }
        }
      }
    } catch {
      // Fallback cleanly to deterministic local semantic vector
    }

    return {
      vector: computeLocalVector(text),
      model: 'vyntheryx-local-ngram-v1',
    };
  }
}
