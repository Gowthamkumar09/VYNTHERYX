import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSqlMigration, runAgent } from '../src/agent.mjs';

test('audits SQLite integrity and SQL migrations', async () => {
  const bad = auditSqlMigration('CREATE TABLE items (user_id TEXT REFERENCES users(id));');
  assert.equal(bad.ok, false);
  const res = await runAgent({ dbPath: ':memory:' });
  assert.equal(res.fkIssuesCount, 0);
});

test('schema audit: missing PK, FK without index, TEXT dates, no NOT NULL', () => {
  const sql = `
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
    CREATE TABLE posts (
      id INTEGER PRIMARY KEY,
      author_id INTEGER REFERENCES users(id),
      created_at TEXT,
      title TEXT NOT NULL
    );
    CREATE TABLE logs (message TEXT, level TEXT);
  `;
  const audit = auditSqlMigration(sql);
  const rules = audit.findings.map((f) => `${f.rule}:${f.table}`);
  assert.ok(rules.includes('fk-without-index:posts'));
  assert.ok(rules.includes('text-date:posts'));
  assert.ok(rules.includes('missing-primary-key:logs'));
  assert.ok(rules.includes('no-not-null:users'));
  assert.equal(audit.tables.length, 3);

  const indexed = auditSqlMigration(sql + '\nCREATE INDEX idx_posts_author ON posts(author_id);');
  assert.equal(indexed.findings.some((f) => f.rule === 'fk-without-index'), false);

  const clean = auditSqlMigration(
    'CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, created_at TIMESTAMP NOT NULL, name TEXT NOT NULL);',
  );
  assert.equal(clean.ok, true);
  assert.equal(auditSqlMigration('').idle, true);
});
