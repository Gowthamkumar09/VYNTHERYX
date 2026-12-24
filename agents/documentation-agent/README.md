# Documentation Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/documentation-agent`).

Validates README completeness against VYNTHERYX 21-section engineering documentation standards and checks relative file links.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Documentation-Agent*

## Capabilities
- Verifies all 21 mandatory README sections (problem, architecture, env vars, API, security, license)
- Scores documentation readiness deterministically

## Running & Testing
```bash
cd agents/documentation-agent
npm test
node src/cli.mjs '{}'
```
