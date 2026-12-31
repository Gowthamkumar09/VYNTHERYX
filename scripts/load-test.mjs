#!/usr/bin/env node
/**
 * Load/performance test (#117): bounded, dependency-free. Hits public
 * read routes of a running server (LOAD_BASE_URL, default local API)
 * with fixed concurrency and fails if p95 exceeds the perf budget.
 * Never run against production without operator intent: default is
 * localhost and total requests are capped.
 */
const base = (process.env.LOAD_BASE_URL || 'http://127.0.0.1:4310').replace(/\/$/, '');
const total = Math.min(500, Math.max(10, Number(process.env.LOAD_REQUESTS) || 100));
const concurrency = Math.min(20, Math.max(1, Number(process.env.LOAD_CONCURRENCY) || 10));
const p95BudgetMs = Number(process.env.LOAD_P95_BUDGET_MS) || 2000;
const paths = ['/api/v1/health', '/api/v1/agents', '/api/v1/global/overview'];
const latencies = [];
let errors = 0, next = 0;
async function worker() {
  while (next < total) {
    const i = next++;
    const started = performance.now();
    try {
      const res = await fetch(base + paths[i % paths.length]);
      await res.arrayBuffer();
      if (res.status >= 500) errors++;
    } catch { errors++; }
    latencies.push(performance.now() - started);
  }
}
const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, worker));
latencies.sort((a, b) => a - b);
const pct = (q) => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))];
const summary = { base, total, concurrency, errors, wallMs: Math.round(performance.now() - started),
  p50Ms: Math.round(pct(0.5)), p95Ms: Math.round(pct(0.95)), p99Ms: Math.round(pct(0.99)), p95BudgetMs };
console.log(JSON.stringify(summary, null, 2));
if (errors > 0 || summary.p95Ms > p95BudgetMs) { console.error('LOAD TEST FAILED: errors or p95 over budget'); process.exit(1); }
console.log('LOAD TEST PASSED');
