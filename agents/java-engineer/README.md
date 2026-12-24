# Java Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/java-engineer`).

Validates Java class/file alignment, Runtime.exec hazards, and invokes JDK 24 javac verification when requested.


## Capabilities
- Verifies public class declarations and detects Runtime.getRuntime().exec hazards
- Compiles Java sources with javac when JDK is available

## Running & Testing
```bash
cd agents/java-engineer
npm test
node src/cli.mjs '{}'
```
