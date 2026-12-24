# C Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/c-engineer`).

Audits C source code for unsafe standard library calls (gets, strcpy, sprintf) and runs gcc syntax/compilation verification.


## Capabilities
- Detects unsafe C buffer functions and missing header guards
- Invokes gcc -fsyntax-only or binary build compilation when compiler is available

## Running & Testing
```bash
cd agents/c-engineer
npm test
node src/cli.mjs '{}'
```
