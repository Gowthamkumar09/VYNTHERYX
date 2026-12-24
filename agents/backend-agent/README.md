# Backend Developer Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/backend-agent`).

Validates HTTP/REST API route contracts, mandatory /health endpoints, and server service readiness.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Backend-Agent*

## Capabilities
- Audits route handlers for explicit /health readiness and schema validation
- Supports multi-runtime backend verification specs

## Running & Testing
```bash
cd agents/backend-agent
npm test
node src/cli.mjs '{}'
```
