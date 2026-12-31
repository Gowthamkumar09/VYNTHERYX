#!/usr/bin/env node
/**
 * DB backup / restore drill (#57), zero-dependency.
 * Usage: node scripts/db-backup-drill.mjs [dbPath] [keepCopyAt]
 * Defaults: data/vyntheryx.db, drill copy deleted after verification.
 * Prints JSON counts only — never row contents (encrypted secrets live
 * in the DB). Exit 1 when integrity_check is not ok.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2] || 'data/vyntheryx.db';
const keepAt = process.argv[3] || null;
if (!fs.existsSync(dbPath)) {
  console.error(JSON.stringify({ ok: false, error: `database not found: ${dbPath}` }));
  process.exit(1);
}
const dest = keepAt
  ? path.resolve(keepAt)
  : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-backup-')), 'drill.db');
if (keepAt) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { force: true });
}
const started = Date.now();
try {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.prepare('VACUUM INTO ?').run(dest);
  } finally {
    db.close();
  }
  const bytes = fs.statSync(dest).size;
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
  const copy = new DatabaseSync(dest, { readOnly: true });
  let integrity = 'unknown';
  const tableCounts = {};
  let totalRows = 0;
  try {
    const row = copy.prepare('PRAGMA integrity_check').get();
    integrity = String(row ? Object.values(row)[0] : 'unknown');
    const tables = copy
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all();
    for (const { name } of tables) {
      const n = Number(copy.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get().n);
      tableCounts[name] = n;
      totalRows += n;
    }
  } finally {
    copy.close();
  }
  const result = {
    ok: integrity === 'ok',
    integrity,
    bytes,
    sha256,
    tableCounts,
    totalRows,
    keptAt: keepAt,
    durationMs: Date.now() - started,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
} finally {
  if (!keepAt) fs.rmSync(path.dirname(dest), { recursive: true, force: true });
}
