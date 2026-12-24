# Testing Engineer Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/testing-agent`).

Discovers and executes automated test suites in isolated child processes and reports exact pass/fail evidence.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Testing-Agent*

## Capabilities
- Recursively discovers *.test.mjs / *.test.js test files
- Runs isolated test commands without blocking or fabricating results

## Running & Testing
```bash
cd agents/testing-agent
npm test
node src/cli.mjs '{}'
```
