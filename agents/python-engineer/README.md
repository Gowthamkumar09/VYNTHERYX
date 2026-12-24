# Python Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/python-engineer`).

Audits Python modules for unsafe eval/pickle usage, syntax compilation via py_compile, and unittest verification.


## Capabilities
- Detects eval/exec and unverified pickle deserialization patterns
- Runs python -m py_compile and unittest suites on target projects

## Running & Testing
```bash
cd agents/python-engineer
npm test
node src/cli.mjs '{}'
```
