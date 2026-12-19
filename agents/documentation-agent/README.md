# Documentation Agent

> Part of the unified **VYNTRIX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTRIX/agents/documentation-agent`).

Validates README completeness against VYNTRIX 21-section engineering documentation standards and checks relative file links.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTRIX-Documentation-Agent*

## Capabilities
- Verifies all 21 mandatory README sections (problem, architecture, env vars, API, security, license)
- Scores documentation readiness deterministically

## Running & Testing
```bash
cd agents/documentation-agent
npm test
node src/cli.mjs '{}'
```
