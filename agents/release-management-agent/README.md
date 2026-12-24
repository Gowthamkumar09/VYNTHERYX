# Release Management Engineer

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/release-management-agent`).

Computes deterministic SemVer releases from conventional commits, validates changelogs, and prepares verified release notes.


## Capabilities
- Derives major/minor/patch SemVer increments strictly from commit history
- Generates markdown changelog release blocks

## Running & Testing
```bash
cd agents/release-management-agent
npm test
node src/cli.mjs '{}'
```
