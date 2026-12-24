# Performance Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/performance-agent`).

Computes deterministic percentile latency telemetry (p50/p95/p99), error rates, and flags synchronous I/O bottlenecks.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Monitoring-Agent*

## Capabilities
- Calculates p50/p95/p99 SLA latency distributions from real sample telemetry
- Audits async route handlers for blocking readFileSync/execFileSync hotspots

## Running & Testing
```bash
cd agents/performance-agent
npm test
node src/cli.mjs '{}'
```
