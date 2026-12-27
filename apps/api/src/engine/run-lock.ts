/**
 * Code-level run lock for the daily engine.
 *
 * Two workflows (daily-engineering + global-discovery) both cron at
 * 00:30 UTC and discovery also every 6h, with no concurrency guard, so
 * overlapping runs could double-ship. Workflow files cannot be pushed
 * through the connector (owner paste: docs/WORKFLOW_OWNER_PASTE.md),
 * so the engine itself refuses to run twice at once: an exclusive lock
 * file in reports/ (gitignored), stale after 35 minutes so a crashed
 * run never wedges the schedule forever.
 */
import fs from 'node:fs';
import path from 'node:path';

export const RUN_LOCK_STALE_MS = 35 * 60_000;

export function runLockPath(reportsDir: string): string {
  return path.join(reportsDir, '.daily-run.lock');
}

export interface RunLock {
  release: () => void;
}

/** Returns a lock handle, or null when another run already holds it. */
export function acquireRunLock(
  reportsDir: string,
  now = Date.now(),
): RunLock | null {
  fs.mkdirSync(reportsDir, { recursive: true });
  const file = runLockPath(reportsDir);
  const payload = JSON.stringify({ pid: process.pid, startedAt: now });
  try {
    fs.writeFileSync(file, payload, { flag: 'wx' });
  } catch {
    // Held: steal only when stale (crashed/killed previous run).
    try {
      const held = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        startedAt?: number;
      };
      if (now - (held.startedAt ?? 0) < RUN_LOCK_STALE_MS) return null;
      fs.writeFileSync(file, payload);
    } catch {
      return null;
    }
  }
  let released = false;
  return {
    release: () => {
      if (released) return;
      released = true;
      try {
        const held = JSON.parse(fs.readFileSync(file, 'utf8')) as {
          pid?: number;
        };
        if (held.pid === process.pid) fs.unlinkSync(file);
      } catch {
        /* already gone */
      }
    },
  };
}

/**
 * Append one run's section to the day's report instead of overwriting
 * it. Same-day re-runs previously replaced the file, so counters from
 * different runs contradicted each other with no trace of the earlier
 * run. Now: one title, one timestamped section per run, single
 * snapshot of counts inside each section.
 */
export function appendDailyReport(
  files: string[],
  dateIst: string,
  triggerType: string,
  sectionMarkdown: string,
  now = new Date(),
): void {
  const title = `# VYNTHERYX Daily Engineering Report — ${dateIst}`;
  const body = sectionMarkdown.startsWith(title)
    ? sectionMarkdown.slice(title.length).trimStart()
    : sectionMarkdown;
  const section = `## Run ${now.toISOString()} · trigger \`${triggerType}\`\n\n${body}`;
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8');
      if (existing.includes(title)) {
        fs.writeFileSync(file, `${existing.trimEnd()}\n\n${section}\n`, 'utf8');
        continue;
      }
    }
    fs.writeFileSync(file, `${title}\n\n${section}\n`, 'utf8');
  }
}
