# Quality and Monitoring Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/quality-monitoring-agent`).

Consolidates secret-leak quality gates, SLA telemetry checks, and monolithic file threshold checks.


## Capabilities
- Scans source repositories for accidental credential leaks and file bloat
- Evaluates latency telemetry & test evidence completeness

## Running & Testing
```bash
cd agents/quality-monitoring-agent
npm test
node src/cli.mjs '{}'
```
