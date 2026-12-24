# Deployment Engineer Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/deployment-agent`).

Audits Dockerfile readiness, Vercel/Netlify/Render configs, and executes real HTTP /health endpoint probes.


## Capabilities
- Audits Dockerfile for FROM, EXPOSE, HEALTHCHECK, and port contracts
- Performs HTTP /health readiness probes and measures exact latency

## Running & Testing
```bash
cd agents/deployment-agent
npm test
node src/cli.mjs '{}'
```
