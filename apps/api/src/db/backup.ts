import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * DB backup / restore drill (#57): snapshot the live SQLite database
 * with VACUUM INTO (consistent even under WAL), then prove the copy is
 * usable by reopening it, running integrity_check and counting rows
 * per table. The drill copy is deleted unless the caller names a
 * destination; row contents (which include encrypted secrets) are
 * never returned, only counts. A scheduled off-host backup still needs
 * an owner-chosen destination — this proves the mechanism works.
 */
export interface BackupDrillResult {
  ok: boolean;
  integrity: string;
  bytes: number;
  sha256: string;
  tableCounts: Record<string, number>;
  totalRows: number;
  keptAt: string | null;
  durationMs: number;
}

export function runBackupDrill(
  db: DatabaseSync,
  destinationPath?: string,
): BackupDrillResult {
  const started = Date.now();
  const dest =
    destinationPath ??
    path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-backup-')),
      'drill.db',
    );
  if (destinationPath) {
    fs.mkdirSync(path.dirname(path.resolve(destinationPath)), { recursive: true });
    fs.rmSync(destinationPath, { force: true });
  }
  try {
    db.prepare('VACUUM INTO ?').run(dest);
    const bytes = fs.statSync(dest).size;
    const sha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(dest))
      .digest('hex');
    const copy = new DatabaseSync(dest, { readOnly: true });
    try {
      const integrityRow = copy
        .prepare('PRAGMA integrity_check')
        .get() as Record<string, unknown> | undefined;
      const integrity = String(
        integrityRow ? Object.values(integrityRow)[0] : 'unknown',
      );
      const tables = copy
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as Array<{ name: string }>;
      const tableCounts: Record<string, number> = {};
      let totalRows = 0;
      for (const { name } of tables) {
        const row = copy
          .prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`)
          .get() as { n: number };
        tableCounts[name] = Number(row.n);
        totalRows += Number(row.n);
      }
      return {
        ok: integrity === 'ok',
        integrity,
        bytes,
        sha256,
        tableCounts,
        totalRows,
        keptAt: destinationPath ?? null,
        durationMs: Date.now() - started,
      };
    } finally {
      copy.close();
    }
  } finally {
    if (!destinationPath) {
      fs.rmSync(path.dirname(dest), { recursive: true, force: true });
    }
  }
}
