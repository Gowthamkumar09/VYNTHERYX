import dns from 'node:dns/promises';
import net from 'node:net';
import type { ToolDescriptorDTO } from '@vyntheryx/shared';
import {
  computeLocalVector,
  cosineSimilarity,
  type EmbeddingService,
} from '../ai/embeddings.js';
import type { ToolSchema } from '../ai/types.js';
import type { VyntheryxStore } from '../db/repositories.js';

export interface ToolContext {
  workspaceId: string;
  thinkspaceId?: string;
  sourceLabel?: string;
}

export interface ToolExecutionResult {
  ok: boolean;
  data: unknown;
  durationMs: number;
}

interface RegisteredTool extends ToolSchema {
  execute: (
    args: Record<string, unknown>,
    ctx: ToolContext,
  ) => Promise<unknown>;
}

/**
 * Safe mathematical expression parser (no eval / new Function).
 */
export function safeEvaluateMath(expression: string): number {
  const input = expression.trim();
  if (!input) throw new Error('Empty math expression.');
  let pos = 0;

  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos++;
  };

  const parseIdent = (): string => {
    const start = pos;
    while (pos < input.length && /[a-zA-Z0-9_]/.test(input[pos])) pos++;
    return input.slice(start, pos);
  };

  const parseNumber = (): number => {
    const start = pos;
    while (pos < input.length && /[0-9.]/.test(input[pos])) pos++;
    if (pos < input.length && (input[pos] === 'e' || input[pos] === 'E')) {
      pos++;
      if (input[pos] === '+' || input[pos] === '-') pos++;
      while (pos < input.length && /[0-9]/.test(input[pos])) pos++;
    }
    const val = Number(input.slice(start, pos));
    if (Number.isNaN(val)) {
      throw new Error(`Invalid number at position ${start}`);
    }
    return val;
  };

  const parseExpr = (): number => parseAddSub();

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === '+' || ch === '-') {
        pos++;
        const right = parseMulDiv();
        left = ch === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parsePow();
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === '*' || ch === '/' || ch === '%') {
        pos++;
        const right = parsePow();
        if (ch === '*') left *= right;
        else if (ch === '/') {
          if (right === 0) throw new Error('Division by zero');
          left /= right;
        } else {
          left %= right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePow = (): number => {
    let left = parseUnary();
    skipWs();
    if (input[pos] === '^') {
      pos++;
      const right = parsePow();
      left = Math.pow(left, right);
    }
    return left;
  };

  const parseUnary = (): number => {
    skipWs();
    if (input[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    if (input[pos] === '+') {
      pos++;
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    skipWs();
    const ch = input[pos];
    if (ch === '(') {
      pos++;
      const val = parseExpr();
      skipWs();
      if (input[pos] !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      pos++;
      return val;
    }
    if (ch !== undefined && /[0-9.]/.test(ch)) {
      return parseNumber();
    }
    if (ch !== undefined && /[a-zA-Z_]/.test(ch)) {
      const ident = parseIdent().toLowerCase();
      skipWs();
      if (ident === 'pi') return Math.PI;
      if (ident === 'e') return Math.E;
      if (input[pos] !== '(') {
        throw new Error(`Unknown identifier: ${ident}`);
      }
      pos++;
      const args: number[] = [];
      skipWs();
      if (input[pos] !== ')') {
        while (true) {
          args.push(parseExpr());
          skipWs();
          if (input[pos] === ',') {
            pos++;
            continue;
          }
          break;
        }
      }
      if (input[pos] !== ')') {
        throw new Error(`Expected ')' after ${ident} arguments`);
      }
      pos++;
      switch (ident) {
        case 'sqrt':
          return Math.sqrt(args[0]);
        case 'abs':
          return Math.abs(args[0]);
        case 'round':
          return Math.round(args[0]);
        case 'floor':
          return Math.floor(args[0]);
        case 'ceil':
          return Math.ceil(args[0]);
        case 'log':
        case 'log10':
          return Math.log10(args[0]);
        case 'ln':
          return Math.log(args[0]);
        case 'exp':
          return Math.exp(args[0]);
        case 'sin':
          return Math.sin(args[0]);
        case 'cos':
          return Math.cos(args[0]);
        case 'tan':
          return Math.tan(args[0]);
        case 'min':
          return Math.min(...args);
        case 'max':
          return Math.max(...args);
        case 'pow':
          return Math.pow(args[0], args[1]);
        default:
          throw new Error(`Unsupported math function: ${ident}`);
      }
    }
    throw new Error(`Unexpected token at position ${pos}`);
  };

  const result = parseExpr();
  skipWs();
  if (pos < input.length) {
    throw new Error(`Unexpected trailing character "${input[pos]}"`);
  }
  if (!Number.isFinite(result)) {
    throw new Error('Expression evaluated to non-finite number');
  }
  return result;
}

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

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  constructor(
    private readonly store: VyntheryxStore,
    private readonly embeddings: EmbeddingService,
    private readonly webDeps: { resolve?: HostResolver; fetchFn?: typeof fetch } = {},
  ) {
    this.registerBuiltins();
  }

  private registerBuiltins(): void {
    this.register({
      name: 'memory_search',
      description:
        'Search VYNTHERYX persistent semantic memory in the current workspace for relevant prior facts, insights, and decisions.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Natural language search query.',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of matching memory items (1-15).',
          },
        },
        required: ['query'],
      },
      execute: async (args, ctx) => {
        const query = String(args.query ?? '').trim();
        const limit = Math.min(15, Math.max(1, Number(args.limit ?? 5)));
        if (!query) return { results: [] };

        const records = this.store.listMemoryNodes(ctx.workspaceId);
        if (records.length === 0) return { results: [] };

        const queryVec = (await this.embeddings.embed(query)).vector;
        const localQueryVec = computeLocalVector(query);
        const queryTerms = query
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 2);

        const scored = records.map((rec) => {
          const textBlob = `${rec.title} ${rec.content} ${rec.tags.join(' ')}`;
          let sim = 0;
          if (rec.embedding && rec.embedding.length === queryVec.length) {
            sim = cosineSimilarity(queryVec, rec.embedding);
          } else {
            sim = cosineSimilarity(localQueryVec, computeLocalVector(textBlob));
          }
          const lowerBlob = textBlob.toLowerCase();
          const keywordHits = queryTerms.reduce(
            (acc, term) => (lowerBlob.includes(term) ? acc + 1 : acc),
            0,
          );
          const keywordBoost =
            queryTerms.length > 0 ? (keywordHits / queryTerms.length) * 0.35 : 0;
          const score = Number((sim * 0.65 + keywordBoost).toFixed(4));
          return {
            id: rec.id,
            kind: rec.kind,
            title: rec.title,
            content: rec.content,
            tags: rec.tags,
            importance: rec.importance,
            similarity: score,
          };
        });

        scored.sort((a, b) => b.similarity - a.similarity);
        return { results: scored.filter((r) => r.similarity >= 0.08).slice(0, limit) };
      },
    });

    this.register({
      name: 'memory_store',
      description:
        'Persist a verified fact, architectural decision, insight, or procedure into VYNTHERYX workspace memory.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short descriptive title.' },
          content: {
            type: 'string',
            description: 'Detailed factual content to persist.',
          },
          kind: {
            type: 'string',
            enum: ['fact', 'insight', 'decision', 'procedure', 'reference'],
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
          },
          importance: {
            type: 'number',
            description: 'Importance score between 0 and 1.',
          },
        },
        required: ['title', 'content'],
      },
      execute: async (args, ctx) => {
        const title = String(args.title ?? '').trim().slice(0, 160);
        const content = String(args.content ?? '').trim().slice(0, 20000);
        if (!title || !content) {
          throw new Error('memory_store requires non-empty title and content.');
        }
        const emb = await this.embeddings.embed(`${title}\n${content}`);
        const saved = this.store.createMemoryNode({
          workspaceId: ctx.workspaceId,
          kind:
            (args.kind as
              | 'fact'
              | 'insight'
              | 'decision'
              | 'procedure'
              | 'reference') || 'insight',
          title,
          content,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
          importance:
            typeof args.importance === 'number'
              ? Math.min(1, Math.max(0, args.importance))
              : 0.75,
          source: ctx.sourceLabel || 'agent_tool',
          embedding: emb.vector,
          embeddingModel: emb.model,
        });
        return {
          id: saved.id,
          title: saved.title,
          kind: saved.kind,
          embeddingModel: saved.embeddingModel,
        };
      },
    });

    this.register({
      name: 'calculator_eval',
      description:
        'Evaluate a mathematical expression deterministically (supports arithmetic, powers ^, sqrt, abs, round, floor, ceil, log, ln, min, max, pi, e).',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: 'Mathematical expression such as "(1250 * 0.18) / sqrt(16)".',
          },
        },
        required: ['expression'],
      },
      execute: async (args) => {
        const expression = String(args.expression ?? '');
        const value = safeEvaluateMath(expression);
        return { expression, value };
      },
    });

    this.register({
      name: 'json_transform',
      description:
        'Analyze or aggregate an array of numbers or JSON objects deterministically (operations: stats, count, sum, avg, min, max, pick_keys).',
      parameters: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: ['stats', 'count', 'sum', 'avg', 'min', 'max', 'pick_keys'],
          },
          data: {
            type: 'array',
            description: 'Array of numbers or objects.',
          },
          field: {
            type: 'string',
            description: 'Numeric field name when data contains objects.',
          },
          keys: {
            type: 'array',
            items: { type: 'string' },
            description: 'Keys to pick when operation is pick_keys.',
          },
        },
        required: ['operation', 'data'],
      },
      execute: async (args) => {
        const op = String(args.operation);
        const data = Array.isArray(args.data) ? args.data : [];
        const field = args.field ? String(args.field) : null;

        if (op === 'count') {
          return { count: data.length };
        }
        if (op === 'pick_keys') {
          const keys = Array.isArray(args.keys) ? args.keys.map(String) : [];
          return {
            items: data.map((row) => {
              if (!row || typeof row !== 'object') return row;
              const out: Record<string, unknown> = {};
              for (const k of keys) {
                out[k] = (row as Record<string, unknown>)[k];
              }
              return out;
            }),
          };
        }

        const nums = data
          .map((item) => {
            if (typeof item === 'number') return item;
            if (item && typeof item === 'object' && field) {
              return Number((item as Record<string, unknown>)[field]);
            }
            return NaN;
          })
          .filter((n) => Number.isFinite(n));

        if (nums.length === 0) {
          throw new Error('No finite numeric values found for aggregation.');
        }

        const sum = nums.reduce((a, b) => a + b, 0);
        const avg = sum / nums.length;
        const min = Math.min(...nums);
        const max = Math.max(...nums);
        const variance =
          nums.reduce((acc, v) => acc + (v - avg) ** 2, 0) / nums.length;

        if (op === 'sum') return { sum };
        if (op === 'avg') return { avg };
        if (op === 'min') return { min };
        if (op === 'max') return { max };
        return {
          count: nums.length,
          sum,
          avg,
          min,
          max,
          stdDev: Math.sqrt(variance),
        };
      },
    });

    this.register({
      name: 'web_fetch',
      description:
        'Fetch public HTTP/HTTPS web content and extract readable plain text (blocks private/loopback networks).',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public http:// or https:// URL.' },
          maxChars: {
            type: 'number',
            description: 'Max characters to return (default 6000, max 16000).',
          },
        },
        required: ['url'],
      },
      execute: async (args) => {
        const rawUrl = String(args.url ?? '').trim();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          // Manual redirect loop: every hop is revalidated (DNS + IP
          // ranges) before following, max 3 — a public URL cannot
          // bounce the agent into loopback/metadata/internal hosts.
          let current = await assertPublicWebUrl(rawUrl, this.webDeps.resolve);
          const doFetch = this.webDeps.fetchFn ?? fetch;
          let res: Response | null = null;
          for (let hop = 0; hop <= 3; hop++) {
            res = await doFetch(current.toString(), {
              signal: controller.signal,
              redirect: 'manual',
              headers: {
                'User-Agent': 'VYNTHERYX-Agent/1.0',
                Accept: 'text/html,application/json,text/plain,*/*',
              },
            });
            if (![301, 302, 303, 307, 308].includes(res.status)) break;
            const location = res.headers.get('location');
            if (!location) break;
            if (hop === 3) throw new Error('Refused to fetch: too many redirects.');
            current = await assertPublicWebUrl(new URL(location, current).toString(), this.webDeps.resolve);
          }
          if (!res) throw new Error('Fetch failed.');
          const parsed = current;
          const contentType = res.headers.get('content-type') || '';
          const rawText = await res.text();
          const cleaned = contentType.includes('html')
            ? rawText
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            : rawText.trim();

          const maxChars = Math.min(
            16000,
            Math.max(200, Number(args.maxChars ?? 6000)),
          );
          return {
            url: parsed.toString(),
            status: res.status,
            contentType,
            text: cleaned.slice(0, maxChars),
            truncated: cleaned.length > maxChars,
          };
        } finally {
          clearTimeout(timer);
        }
      },
    });

    this.register({
      name: 'thinkspace_add_node',
      description:
        'Create a new reasoning node on the active ThinkSpace canvas (or the first ThinkSpace in the workspace).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          type: {
            type: 'string',
            enum: ['hypothesis', 'evidence', 'question', 'synthesis', 'agent_output', 'note'],
          },
          x: { type: 'number' },
          y: { type: 'number' },
        },
        required: ['title', 'content'],
      },
      execute: async (args, ctx) => {
        let targetId = ctx.thinkspaceId;
        if (!targetId) {
          const list = this.store.listThinkSpaces(ctx.workspaceId);
          targetId = list[0]?.id;
        }
        if (!targetId) {
          const created = this.store.createThinkSpace(
            ctx.workspaceId,
            'Autonomous ThinkSpace',
          );
          targetId = created.id;
        }
        const graph = this.store.getThinkSpaceGraph(targetId);
        const existingCount = graph?.nodes.length ?? 0;
        const node = this.store.createThinkSpaceNode(targetId, {
          type:
            (args.type as
              | 'hypothesis'
              | 'evidence'
              | 'question'
              | 'synthesis'
              | 'agent_output'
              | 'note') || 'agent_output',
          title: String(args.title ?? '').slice(0, 160),
          content: String(args.content ?? '').slice(0, 16000),
          x:
            typeof args.x === 'number'
              ? args.x
              : 140 + (existingCount % 3) * 340,
          y:
            typeof args.y === 'number'
              ? args.y
              : 140 + Math.floor(existingCount / 3) * 230,
          metadata: { source: ctx.sourceLabel || 'tool' },
        });
        return { thinkspaceId: targetId, nodeId: node.id, title: node.title };
      },
    });
  }

  register(tool: RegisteredTool): void {
    this.tools.set(tool.name, tool);
  }

  listDescriptors(): ToolDescriptorDTO[] {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  }

  getSchemas(names?: string[]): ToolSchema[] {
    const selected = names
      ? names
          .map((n) => this.tools.get(n))
          .filter((t): t is RegisteredTool => Boolean(t))
      : Array.from(this.tools.values());
    return selected.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> {
    const start = Date.now();
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        ok: false,
        data: { error: `Unknown tool "${name}"` },
        durationMs: Date.now() - start,
      };
    }
    try {
      const data = await tool.execute(args, ctx);
      return {
        ok: true,
        data,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        data: { error: err instanceof Error ? err.message : String(err) },
        durationMs: Date.now() - start,
      };
    }
  }
}
