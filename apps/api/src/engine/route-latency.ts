import fs from 'node:fs';
import path from 'node:path';
import { logEvent } from '../observability.js';

/**
 * Real route-latency collection for the performance agent.
 *
 * Every API response records {route template, method, status, elapsedMs}
 * into a capped in-memory ring AND appends to reports/route-latency.jsonl
 * (capped on read), so both the always-on sweep (same process) and the
 * daily CLI sweep (separate process) feed the performance agent measured
 * route latencies — labelled by source, never pooled with patch durations.
 * Route templates (not raw URLs) are stored: no query strings, no ids,
 * no secrets can leak into the file.
 */
export interface RouteLatencySample {
  route: string;
  method: string;
  status: number;
  elapsedMs: number;
  at: string;
}

export const ROUTE_LATENCY_CAP = 500;
const ring: RouteLatencySample[] = [];

export function routeLatencyPath(reportsDir: string): string {
  return path.join(reportsDir, 'route-latency.jsonl');
}

export function recordRouteLatency(
  sample: Omit<RouteLatencySample, 'at'>,
  reportsDir?: string,
): void {
  if (!Number.isFinite(sample.elapsedMs) || sample.elapsedMs < 0) return;
  const entry: RouteLatencySample = {
    route: sample.route.slice(0, 200),
    method: sample.method.toUpperCase().slice(0, 10),
    status: sample.status,
    elapsedMs: Math.round(sample.elapsedMs * 100) / 100,
    at: new Date().toISOString(),
  };
  ring.push(entry);
  if (ring.length > ROUTE_LATENCY_CAP) ring.splice(0, ring.length - ROUTE_LATENCY_CAP);
  if (reportsDir) {
    try {
      fs.mkdirSync(reportsDir, { recursive: true });
      fs.appendFileSync(routeLatencyPath(reportsDir), `${JSON.stringify(entry)}\n`);
    } catch (err) {
      // Latency telemetry must never break a response, but a broken
      // reports dir should not fail silently forever.
      logEvent('warn', 'route_latency_persist_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/** In-memory samples (same process as the API server). */
export function routeLatencySnapshot(): RouteLatencySample[] {
  return [...ring];
}

/** Persisted samples from disk (daily CLI / after restart), newest last. */
export function readPersistedRouteLatency(reportsDir: string): RouteLatencySample[] {
  try {
    const lines = fs.readFileSync(routeLatencyPath(reportsDir), 'utf8')
      .split('\n').filter((l) => l.trim()).slice(-ROUTE_LATENCY_CAP);
    const out: RouteLatencySample[] = [];
    let malformed = 0;
    for (const line of lines) {
      try {
        const row = JSON.parse(line) as RouteLatencySample;
        if (typeof row.elapsedMs === 'number' && Number.isFinite(row.elapsedMs)) out.push(row);
      } catch { malformed++; /* malformed row skipped, not counted */ }
    }
    if (malformed > 0) {
      logEvent('warn', 'route_latency_rows_malformed', { malformed });
    }
    return out;
  } catch {
    return [];
  }
}

/** Group samples into labelled per-route sources for the performance agent. */
export function routeLatencySources(
  samples: RouteLatencySample[],
): Array<{ label: string; samples: number[] }> {
  const byRoute = new Map<string, number[]>();
  for (const s of samples) {
    const key = `${s.method} ${s.route}`;
    const arr = byRoute.get(key) ?? [];
    arr.push(s.elapsedMs);
    byRoute.set(key, arr);
  }
  const sources = [...byRoute.entries()]
    .filter(([, arr]) => arr.length >= 5) // thin routes: all-routes source covers them
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8)
    .map(([label, arr]) => ({ label: `route latency ${label}`, samples: arr }));
  if (samples.length > 0) {
    sources.unshift({
      label: 'route latency all API routes (measured onResponse)',
      samples: samples.map((s) => s.elapsedMs),
    });
  }
  return sources;
}

/** Test helper: clear the in-memory ring. */
export function clearRouteLatency(): void {
  ring.length = 0;
}
