# Database Engineer Agent

> Part of the unified **VYNTHERYX Autonomous AI Engineering Organisation** (`Gowthamkumar09/VYNTHERYX/agents/database-engineer`).

Inspects SQLite/SQL databases and migrations for WAL mode, foreign key integrity, and indexed lookup hygiene.

*Migrated from standalone repository: https://github.com/Gowthamkumar09/VYNTHERYX-Database-Agent*

## Capabilities
- Executes SQLite PRAGMA integrity_check and foreign_key_check via node:sqlite
- Audits CREATE TABLE migrations for primary keys and indexes

## Running & Testing
```bash
cd agents/database-engineer
npm test
node src/cli.mjs '{}'
```
