import crypto from 'node:crypto';
import { redactSecrets } from './security/validation.js';

/**
 * Slice 3 observability primitives (#62/#63/#67/#69): structured JSON
 * logging for the API (agents already had it), request/correlation IDs,
 * opt-in pagination for list endpoints, and a gzip decision helper.
 * Log lines never carry query strings, IPs, cookies or auth headers —
 * route templates only — and every string field is secret-redacted.
 */

export type LogLevel = 'info' | 'warn' | 'error';

export function formatLogLine(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): string {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    clean[key] =
      typeof value === 'string'
        ? redactSecrets(value).slice(0, 500)
        : value;
  }
  return JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    service: 'vyntheryx-api',
    ...clean,
  });
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  sink: (line: string) => void = (line) =>
    level === 'error' ? console.error(line) : console.log(line),
): void {
  // Keep test output readable; VYNTHERYX_STRUCTURED_LOG=1 forces logs on.
  if (process.env.NODE_TEST_CONTEXT && process.env.VYNTHERYX_STRUCTURED_LOG !== '1') {
    return;
  }
  sink(formatLogLine(level, event, fields));
}

const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/;

/** Accept a caller correlation id only if it is a safe opaque token. */
export function sanitizeRequestId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return REQUEST_ID_RE.test(trimmed) ? trimmed : null;
}

export function newRequestId(): string {
  return crypto.randomUUID();
}

export interface Pagination {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  /** True when the caller actually asked for a page (back-compat flag). */
  explicit: boolean;
}

export const MAX_PAGE_LIMIT = 200;

/**
 * Opt-in pagination: without ?limit/?offset the full list is returned
 * exactly as before (existing UI unaffected); with either parameter the
 * page is clamped to [1, 200] and meta describes the whole collection.
 */
export function paginate<T>(
  items: T[],
  query: Record<string, unknown> = {},
): { items: T[]; pagination: Pagination } {
  const hasLimit = query.limit !== undefined && query.limit !== '';
  const hasOffset = query.offset !== undefined && query.offset !== '';
  const total = items.length;
  if (!hasLimit && !hasOffset) {
    return {
      items,
      pagination: { total, limit: total, offset: 0, hasMore: false, explicit: false },
    };
  }
  const rawLimit = Number(query.limit);
  const limit = hasLimit && Number.isFinite(rawLimit)
    ? Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(rawLimit)))
    : MAX_PAGE_LIMIT;
  const rawOffset = Number(query.offset);
  const offset = hasOffset && Number.isFinite(rawOffset)
    ? Math.max(0, Math.trunc(rawOffset))
    : 0;
  const page = items.slice(offset, offset + limit);
  return {
    items: page,
    pagination: {
      total,
      limit,
      offset,
      hasMore: offset + page.length < total,
      explicit: true,
    },
  };
}

/** Gzip only large JSON-ish string/Buffer bodies the client accepts. */
export function shouldGzip(params: {
  acceptEncoding: string | undefined;
  contentType: string | undefined;
  payloadBytes: number;
  alreadyEncoded: boolean;
  method: string;
}): boolean {
  if (params.method === 'HEAD' || params.alreadyEncoded) return false;
  if (params.payloadBytes < 1024) return false;
  if (!/(^|,)\s*gzip\s*(;|,|$)/i.test(params.acceptEncoding ?? '')) return false;
  const type = (params.contentType ?? '').toLowerCase();
  // Never buffer SSE streams or binary/static payloads.
  return type.includes('application/json') || type.startsWith('text/plain');
}

/* ---- Slice 5: Prometheus metrics (#81), tracing (#82), SLOs (#84),
   audit log (#83), overview size guard (#67). All in-memory/bounded,
   aggregate-only labels (route template, method, status class) so no
   secret, IP, query string or user input can leak into a scrape. ---- */

export interface HttpMetricSample { method: string; route: string; status: number; elapsedMs: number }
const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
export class MetricsRegistry {
  private counters = new Map<string, number>();
  private buckets = new Map<string, number[]>();
  private sums = new Map<string, number>();
  private startedAt = Date.now();
  recordHttp(s: HttpMetricSample): void {
    const route = (s.route || 'unknown').replace(/[^A-Za-z0-9_/:.\-]/g, '_').slice(0, 120);
    const key = `${s.method.toUpperCase()}|${route}|${Math.floor(s.status / 100)}xx`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
    const sec = Math.max(0, s.elapsedMs) / 1000;
    const b = this.buckets.get(key) ?? DURATION_BUCKETS.map(() => 0);
    DURATION_BUCKETS.forEach((bound, i) => { if (sec <= bound) b[i] += 1; });
    this.buckets.set(key, b);
    this.sums.set(key, (this.sums.get(key) ?? 0) + sec);
  }
  snapshot() {
    let total = 0, errors = 0;
    for (const [k, v] of this.counters) { total += v; if (k.endsWith('|5xx')) errors += v; }
    return { total, errors, uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000) };
  }
  renderPrometheus(extra: Record<string, number> = {}): string {
    const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const lines = [
      '# HELP vyntheryx_http_requests_total HTTP requests by method, route template and status class.',
      '# TYPE vyntheryx_http_requests_total counter',
    ];
    for (const [key, v] of [...this.counters].sort()) {
      const [method, route, status] = key.split('|');
      lines.push(`vyntheryx_http_requests_total{method="${esc(method)}",route="${esc(route)}",status_class="${esc(status)}"} ${v}`);
    }
    lines.push('# HELP vyntheryx_http_request_duration_seconds HTTP request duration.', '# TYPE vyntheryx_http_request_duration_seconds histogram');
    for (const [key, b] of [...this.buckets].sort()) {
      const [method, route, status] = key.split('|');
      const labels = `method="${esc(method)}",route="${esc(route)}",status_class="${esc(status)}"`;
      DURATION_BUCKETS.forEach((bound, i) => lines.push(`vyntheryx_http_request_duration_seconds_bucket{${labels},le="${bound}"} ${b[i]}`));
      lines.push(`vyntheryx_http_request_duration_seconds_bucket{${labels},le="+Inf"} ${this.counters.get(key) ?? 0}`);
      lines.push(`vyntheryx_http_request_duration_seconds_sum{${labels}} ${(this.sums.get(key) ?? 0).toFixed(6)}`);
      lines.push(`vyntheryx_http_request_duration_seconds_count{${labels}} ${this.counters.get(key) ?? 0}`);
    }
    const snap = this.snapshot();
    lines.push('# HELP vyntheryx_uptime_seconds Process uptime.', '# TYPE vyntheryx_uptime_seconds gauge', `vyntheryx_uptime_seconds ${snap.uptimeSeconds}`);
    lines.push('# HELP vyntheryx_process_resident_memory_bytes Resident memory.', '# TYPE vyntheryx_process_resident_memory_bytes gauge', `vyntheryx_process_resident_memory_bytes ${process.memoryUsage().rss}`);
    for (const [name, v] of Object.entries(extra)) {
      if (!/^[a-z][a-z0-9_]*$/.test(name) || !Number.isFinite(v)) continue;
      lines.push(`# TYPE vyntheryx_${name} gauge`, `vyntheryx_${name} ${v}`);
    }
    return lines.join('\n') + '\n';
  }
}
export const metricsRegistry = new MetricsRegistry();

/** W3C traceparent parse/format (#82); invalid input returns null. */
export function parseTraceparent(value: unknown): { traceId: string; parentSpanId: string } | null {
  if (typeof value !== 'string') return null;
  const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(value.trim());
  if (!m || /^0+$/.test(m[1]) || /^0+$/.test(m[2])) return null;
  return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase() };
}
export interface SpanRecord { traceId: string; spanId: string; parentSpanId?: string; name: string; startMs: number; durationMs: number; status: number }
export class SpanBuffer {
  private spans: SpanRecord[] = [];
  constructor(private readonly cap = 500) {}
  record(span: SpanRecord): void { this.spans.push(span); if (this.spans.length > this.cap) this.spans.splice(0, this.spans.length - this.cap); }
  list(limit = 100): SpanRecord[] { return this.spans.slice(-Math.min(Math.max(1, limit), this.cap)).reverse(); }
  /** OTLP/HTTP JSON payload for an opt-in collector; no exporter runs by default. */
  toOtlpJson(): unknown {
    return { resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'vyntheryx-api' } }] },
      scopeSpans: [{ scope: { name: 'vyntheryx' }, spans: this.spans.map((s) => ({
        traceId: s.traceId, spanId: s.spanId, parentSpanId: s.parentSpanId ?? '', name: s.name,
        startTimeUnixNano: String(Math.round(s.startMs * 1e6)),
        endTimeUnixNano: String(Math.round((s.startMs + s.durationMs) * 1e6)),
        status: { code: s.status >= 500 ? 2 : 1 },
      })) }] }] };
  }
}
export const spanBuffer = new SpanBuffer();
export function newTraceId(): string { return crypto.randomBytes(16).toString('hex'); }
export function newSpanId(): string { return crypto.randomBytes(8).toString('hex'); }

/** SLO definitions + honest evaluation (#84): insufficient data is reported, never faked green. */
export const SLO_DEFINITIONS = [
  { id: 'api-availability', objective: 0.99, window: 'process lifetime (in-memory); 30d needs external monitor', description: 'Non-5xx share of HTTP requests' },
  { id: 'sweep-success', objective: 0.95, window: 'persisted sweep history', description: 'Agents ok / agents total in latest persisted sweep' },
  { id: 'mission-latency', objective: 0.9, window: 'per engine run', description: 'Approved missions verified within one 20-min engine budget (data accumulates)' },
] as const;
export function evaluateSlos(input: { httpTotal: number; httpErrors: number; sweepOk?: number | null; sweepTotal?: number | null }) {
  const avail = input.httpTotal >= 20 ? 1 - input.httpErrors / input.httpTotal : null;
  const sweep = input.sweepTotal && input.sweepTotal > 0 ? (input.sweepOk ?? 0) / input.sweepTotal : null;
  const row = (id: string, objective: number, observed: number | null, note: string) => ({
    id, objective, observed, errorBudgetRemaining: observed === null ? null : Math.max(0, (observed - objective) / (1 - objective)),
    status: observed === null ? 'insufficient-data' : observed >= objective ? 'met' : 'breached', note,
  });
  return [
    row('api-availability', 0.99, avail, input.httpTotal >= 20 ? `${input.httpTotal} requests this process` : 'needs >=20 requests this process; long-window uptime is external monitoring'),
    row('sweep-success', 0.95, sweep, sweep === null ? 'no persisted sweep yet' : 'latest persisted sweep'),
    row('mission-latency', 0.9, null, 'mission duration history is not yet accumulated; objective defined, not claimed'),
  ];
}

/** Operator audit log (#83): bounded ring, route/role/status only — never bodies, tokens or IPs. */
export interface AuditEntry { ts: string; event: string; account: string; role: string; method?: string; route?: string; status?: number }
export class AuditLog {
  private entries: AuditEntry[] = [];
  constructor(private readonly cap = 500) {}
  record(e: Omit<AuditEntry, 'ts'>): void {
    const clean = { ...e, account: String(e.account).slice(0, 64), route: e.route?.split('?')[0].slice(0, 160) };
    this.entries.push({ ts: new Date().toISOString(), ...clean });
    if (this.entries.length > this.cap) this.entries.splice(0, this.entries.length - this.cap);
    logEvent('info', 'audit', { ...clean });
  }
  list(limit = 100): AuditEntry[] { return this.entries.slice(-Math.min(Math.max(1, limit), this.cap)).reverse(); }
}
export const auditLog = new AuditLog();

/**
 * Overview payload guard (#67): overview routes embed nested arrays.
 * Default cap 100 items/array (UI lists stay intact); ?limit=N (1..200)
 * paginates every embedded array; ?offset applies too. Adds `_overview`
 * meta naming truncated arrays with their true totals — nothing is
 * silently dropped. Strings are capped at 4000 chars in overviews.
 */
export function capOverviewPayload<T>(payload: T, query: Record<string, unknown> = {}): T {
  const explicit = query.limit !== undefined || query.offset !== undefined;
  const rawLimit = Number(query.limit);
  const limit = explicit && Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : explicit ? 50 : 100;
  const rawOffset = Number(query.offset);
  const offset = explicit && Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  const truncated: Record<string, number> = {};
  const walk = (value: unknown, path: string, depth: number): unknown => {
    if (depth > 6) return value;
    if (Array.isArray(value)) {
      if (value.length > offset + limit || offset > 0) truncated[path || 'root'] = value.length;
      return value.slice(offset, offset + limit).map((v, i) => walk(v, `${path}[${i}]`, depth + 1));
    }
    if (typeof value === 'string') return value.length > 4000 ? value.slice(0, 4000) + '…' : value;
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = walk(v, path ? `${path}.${k}` : k, depth + 1);
      return out;
    }
    return value;
  };
  const capped = walk(payload, '', 0) as Record<string, unknown>;
  if (capped && typeof capped === 'object' && !Array.isArray(capped)) {
    capped._overview = { limit, offset, explicit, truncatedArrays: truncated, note: 'Embedded arrays capped; use ?limit&offset or the dedicated list route for the rest.' };
  }
  return capped as T;
}

/** Weak ETag for API GET revalidation (#68). */
export function etagFor(payload: string | Buffer): string {
  return `W/"${crypto.createHash('sha256').update(payload).digest('base64url').slice(0, 27)}"`;
}
