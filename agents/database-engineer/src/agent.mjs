import { DatabaseSync } from 'node:sqlite';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditSqlMigration(sql) {
  const warnings = [];
  if (!/PRIMARY\s+KEY/i.test(sql)) warnings.push('Table definition missing explicit PRIMARY KEY.');
  if (/REFERENCES/i.test(sql) && !/CREATE\s+INDEX/i.test(sql)) warnings.push('Foreign key present without supporting CREATE INDEX.');
  return { ok: warnings.length === 0, warnings };
}

export async function runAgent(input = {}) {
  const dbPath = input.dbPath || ':memory:';
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
    const migrationAudit = input.sql ? auditSqlMigration(input.sql) : null;
    return { status: 'completed', integrity, fkIssuesCount: fkIssues.length, migrationAudit };
  } finally {
    db.close();
  }
}
