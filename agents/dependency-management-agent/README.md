# Dependency Management Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/dependency-management-agent`).

Audits package.json & requirements manifests for unpinned wildcard ranges, duplicate dependencies, and lockfile coverage.


## Capabilities
- Detects "*" or "latest" unpinned dependency specifiers in JS & Python manifests
- Checks lockfile alignment alongside package declarations

## Running & Testing
```bash
cd agents/dependency-management-agent
npm test
node src/cli.mjs '{}'
```
