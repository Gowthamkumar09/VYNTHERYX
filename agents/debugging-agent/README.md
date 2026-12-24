# Debugging Engineer Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/debugging-agent`).

Parses error stack traces across V8/Python/Java, executes static syntax checks, and isolates root causes.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Debugging-Agent*

## Capabilities
- Executes node --check over target scripts to isolate syntax defects
- Parses stack trace file paths and line/column numbers deterministically

## Running & Testing
```bash
cd agents/debugging-agent
npm test
node src/cli.mjs '{}'
```
