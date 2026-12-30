import { DatabaseSync } from 'node:sqlite';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixSqlMigration, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseTables(sql) {
  const tables = [];
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`[]?([\w.]+)["'`\]]?\s*\(/gi;
  let m;
  while ((m = re.exec(sql)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < sql.length && depth > 0) {
      if (sql[i] === '(') depth += 1;
      else if (sql[i] === ')') depth -= 1;
      i += 1;
    }
    tables.push({ name: m[1], body: sql.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return tables;
}

/**
 * Per-table schema audit: missing PRIMARY KEY, foreign keys with no index
 * covering the FK column, dates stored as TEXT/VARCHAR, and tables where no
 * column is NOT NULL (every row can be mostly NULLs). Structured findings
 * plus the original human-readable warnings.
 */
export function auditSqlMigration(sql) {
  const text = String(sql ?? '');
  if (!text.trim()) {
    return { ok: true, idle: true, note: 'No SQL supplied; nothing audited.', warnings: [], findings: [], tables: [] };
  }
  const findings = [];
  const add = (rule, severity, table, column, message) =>
    findings.push({ rule, severity, table, column: column || null, message });

  const indexedColumns = new Set();
  for (const m of text.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w."'`[\]]+\s+ON\s+["'`[]?([\w.]+)["'`\]]?\s*\(([^)]+)\)/gi)) {
    for (const col of m[2].split(',')) {
      indexedColumns.add(`${m[1].toLowerCase()}.${col.trim().replace(/["'`[\]]/g, '').split(/\s+/)[0].toLowerCase()}`);
    }
  }

  // Destructive statements: a migration that drops/truncates or deletes
  // without WHERE destroys data irreversibly — flag before it runs.
  const codeOnly = text.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of codeOnly.matchAll(/\bDROP\s+(TABLE|DATABASE|SCHEMA)\s+(?:IF\s+EXISTS\s+)?["'`[]?([\w.]+)/gi)) {
    add('destructive-drop', 'critical', m[2], null,
      `DROP ${m[1].toUpperCase()} ${m[2]} permanently destroys data; require an explicit backup/rollback plan before running.`);
  }
  for (const m of codeOnly.matchAll(/\bTRUNCATE\s+(?:TABLE\s+)?["'`[]?([\w.]+)/gi)) {
    add('destructive-truncate', 'critical', m[1], null,
      `TRUNCATE ${m[1]} deletes every row; require an explicit backup/rollback plan before running.`);
  }
  for (const stmt of codeOnly.split(';')) {
    const del = stmt.match(/\bDELETE\s+FROM\s+["'`[]?([\w.]+)/i);
    if (del && !/\bWHERE\b/i.test(stmt)) {
      add('delete-without-where', 'high', del[1], null,
        `DELETE FROM ${del[1]} has no WHERE clause; it removes every row.`);
    }
    const upd = stmt.match(/\bUPDATE\s+["'`[]?([\w.]+)\s+SET\b/i);
    if (upd && !/\bWHERE\b/i.test(stmt)) {
      add('update-without-where', 'high', upd[1], null,
        `UPDATE ${upd[1]} has no WHERE clause; it rewrites every row.`);
    }
  }
  if (/\bBEGIN\b/i.test(codeOnly) && !/\b(COMMIT|ROLLBACK)\b/i.test(codeOnly)) {
    add('uncommitted-transaction', 'high', null, null, 'BEGIN without COMMIT/ROLLBACK in this migration; the transaction is left open and locks are held.');
  }
  for (const m of codeOnly.matchAll(/\bALTER\s+TABLE\s+["'`[]?([\w.]+)["'`\]]?\s+DROP\s+COLUMN\s+["'`[]?(\w+)/gi)) {
    add('drop-column', 'high', m[1], m[2], `ALTER TABLE ${m[1]} DROP COLUMN ${m[2]} permanently destroys that column data; require a backup/rollback plan.`);
  }
  for (const m of codeOnly.matchAll(/\bSELECT\s+\*\s+FROM\s+["'`[]?([\w.]+)/gi)) {
    add('select-star', 'medium', m[1], null,
      `SELECT * FROM ${m[1]} couples code to column order/count and over-fetches; name the columns explicitly.`);
  }
  for (const m of codeOnly.matchAll(/\bVARCHAR(?!\s*\()/gi)) add('varchar-no-length', 'medium', null, null, 'VARCHAR without a length is engine-dependent (1 char in some, error in others); declare VARCHAR(n).');
  for (const stmt of codeOnly.split(';')) { if (/\bSELECT\b/i.test(stmt) && /\bFROM\b/i.test(stmt) && !/\bWHERE\b/i.test(stmt) && !/\bLIMIT\b/i.test(stmt) && !/\bCOUNT\s*\(/i.test(stmt)) add('unbounded-select', 'medium', null, null, 'SELECT with no WHERE and no LIMIT reads the whole table; paginate or filter.'); }
  for (const m of codeOnly.matchAll(/\b(price|amount|balance|total)\s+(FLOAT|REAL|DOUBLE)\b/gi)) add('float-money-column', 'high', null, m[1], `${m[1]} stored as ${m[2].toUpperCase()} accumulates binary rounding error; use DECIMAL(12,2) for money.`);
  if (/CREATE\s+TABLE/i.test(codeOnly) && !/created_at/i.test(codeOnly)) add('missing-audit-timestamp', 'low', null, null, 'Table has no created_at audit timestamp; row provenance/debugging will be guesswork.');
  { const pkCols = new Set([...codeOnly.matchAll(/(\w+)\s+\w+(?:\([^)]*\))?\s+PRIMARY\s+KEY/gi)].map((m) => m[1].toLowerCase())); for (const m of codeOnly.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w."'`[\]]+\s+ON\s+["'`[]?[\w.]+["'`\]]?\s*\(\s*(\w+)\s*\)/gi)) { if (pkCols.has(m[1].toLowerCase())) add('redundant-pk-index', 'low', null, m[1], `Index on primary-key column ${m[1]} duplicates the PK index; it only costs writes.`); } }
  if (/CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(codeOnly)) add('create-table-not-idempotent', 'low', null, null, 'CREATE TABLE without IF NOT EXISTS fails on re-run; migrations should be idempotent or versioned.');
  const tables = parseTables(text);
  const tableSummaries = [];
  for (const table of tables) {
    const columns = [];
    let hasPk = /PRIMARY\s+KEY/i.test(table.body);
    for (const def of splitTopLevel(table.body)) {
      const head = def.match(/^["'`[]?(\w+)["'`\]]?\s+(.+)$/s);
      if (!head) continue;
      const [, name, rest] = head;
      if (/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)$/i.test(name)) {
        if (/^FOREIGN$/i.test(name)) {
          const fk = def.match(/FOREIGN\s+KEY\s*\(\s*["'`[]?(\w+)/i);
          if (fk && !indexedColumns.has(`${table.name.toLowerCase()}.${fk[1].toLowerCase()}`)) {
            add('fk-without-index', 'medium', table.name, fk[1],
              `Foreign key present without supporting CREATE INDEX. (${table.name}.${fk[1]})`);
          }
        }
        continue;
      }
      const type = (rest.match(/^(\w+(?:\s*\(\s*\d+\s*\))?)/) || [])[1] || '';
      const col = {
        name,
        type: type.toUpperCase(),
        primaryKey: /PRIMARY\s+KEY/i.test(rest),
        notNull: /NOT\s+NULL/i.test(rest),
        references: /REFERENCES\s+["'`[]?([\w.]+)/i.test(rest)
          ? rest.match(/REFERENCES\s+["'`[]?([\w.]+)/i)[1] : null,
      };
      if (col.primaryKey) hasPk = true;
      columns.push(col);

      if (col.references && !indexedColumns.has(`${table.name.toLowerCase()}.${name.toLowerCase()}`)) {
        add('fk-without-index', 'medium', table.name, name,
          `Foreign key present without supporting CREATE INDEX. (${table.name}.${name} -> ${col.references})`);
      }
      if (/\bUNIQUE\b/i.test(rest) && !col.notNull && !col.primaryKey) {
        add('nullable-unique-key', 'medium', table.name, name,
          `${table.name}.${name} is UNIQUE but nullable; most engines allow many NULLs, so uniqueness is not actually enforced — add NOT NULL.`);
      }
      if (/^(TEXT|VARCHAR|CHAR|STRING)/i.test(type)
        && /(^|_)(created|updated|deleted|date|time|timestamp|at|on)(_|$)/i.test(name)) {
        add('text-date', 'medium', table.name, name,
          `${table.name}.${name} stores a date/time as ${col.type}; use a temporal type (TIMESTAMP/DATE) so ordering and range queries are correct.`);
      }
    }
    if (!hasPk) {
      add('missing-primary-key', 'high', table.name, null,
        `Table definition missing explicit PRIMARY KEY. (${table.name})`);
    }
    const nullable = columns.filter((c) => !c.notNull && !c.primaryKey);
    if (columns.length > 1 && columns.every((c) => !c.notNull)) {
      add('no-not-null', 'low', table.name, null,
        `${table.name} has no NOT NULL columns; ${nullable.length} column(s) accept NULL (${nullable.map((c) => c.name).join(', ')}).`);
    }
    tableSummaries.push({ name: table.name, columns, hasPrimaryKey: hasPk });
  }
  if (tables.length === 0 && /REFERENCES/i.test(text) && !/CREATE\s+INDEX/i.test(text)) {
    add('fk-without-index', 'medium', null, null, 'Foreign key present without supporting CREATE INDEX.');
  }
  const warnings = findings.map((f) => f.message);
  return { ok: warnings.length === 0, warnings, findings, tables: tableSummaries };
}

export async function runAgent(input = {}) {
  const dbPath = input.dbPath || ':memory:';
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
    const migrationAudit = input.sql ? auditSqlMigration(input.sql) : null;
    const result = { status: 'completed', integrity, fkIssuesCount: fkIssues.length, migrationAudit };
    if (input.fix && input.sql) {
      const fix = autofixSqlMigration(input.sql);
      result.fix = { ...fix, verification: verifyFix(migrationAudit.findings, auditSqlMigration(fix.fixedSource).findings, fix.applied) };
    }
    return result;
  } finally {
    db.close();
  }
}
