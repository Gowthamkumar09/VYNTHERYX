# C++ Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/cpp-engineer`).

Audits modern C++ (C++17/20) codebases for RAII hygiene, include guards, and g++ compilation verification.


## Capabilities
- Analyzes C++ sources for raw memory management vs RAII smart pointers and using namespace std in headers
- Supports g++ syntax and test executable builds when toolchain is installed

## Running & Testing
```bash
cd agents/cpp-engineer
npm test
node src/cli.mjs '{}'
```
