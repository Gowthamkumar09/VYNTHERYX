# Security Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/security-agent`).

Performs credential leak detection, unsafe eval/exec scanning, SSRF checks, and repository security posture auditing.


## Capabilities
- Scans source trees for Gemini/OpenAI/Anthropic/GitHub tokens & private keys
- Flags dynamic shell execution patterns and missing validation controls

## Running & Testing
```bash
cd agents/security-agent
npm test
node src/cli.mjs '{}'
```
