import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSqlMigration, runAgent } from '../src/agent.mjs';

test('audits SQLite integrity and SQL migrations', async () => {
  const bad = auditSqlMigration('CREATE TABLE items (user_id TEXT REFERENCES users(id));');
  assert.equal(bad.ok, false);
  const res = await runAgent({ dbPath: ':memory:' });
  assert.equal(res.fkIssuesCount, 0);
});
