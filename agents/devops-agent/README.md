# DevOps Engineer

> Part of the unified **VYNTRIX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTRIX/agents/devops-agent`).

Validates CI/CD GitHub Actions workflows, Asia/Kolkata UTC cron alignment, and environment config parity.


## Capabilities
- Verifies cron expressions against UTC/IST offsets and CI step hygiene
- Checks .env.example vs referenced environment variables

## Running & Testing
```bash
cd agents/devops-agent
npm test
node src/cli.mjs '{}'
```
