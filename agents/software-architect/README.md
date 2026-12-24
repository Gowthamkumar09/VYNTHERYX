# Software Architect Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/software-architect`).

Analyzes repository module graphs, enforces clean layer boundaries, and detects circular dependencies.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Software-Architect*

## Capabilities
- Scans ES module & TypeScript imports across directories to detect cycles
- Evaluates modularity and layer isolation

## Running & Testing
```bash
cd agents/software-architect
npm test
node src/cli.mjs '{}'
```
