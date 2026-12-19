# Research Agent

> Part of the unified **VYNTRIX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTRIX/agents/research-agent`).

Conducts SSRF-guarded technical research from public sources, extracts keywords, and compares supporting evidence.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTRIX-Research-Agent*

## Capabilities
- SSRF-safe public HTTP/HTTPS document retrieval and HTML stripping
- Deterministic term-frequency extraction and uncertainty reporting

## Running & Testing
```bash
cd agents/research-agent
npm test
node src/cli.mjs '{}'
```
