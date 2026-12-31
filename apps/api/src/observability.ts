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
