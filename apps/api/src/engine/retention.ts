/**
 * Retention/rotation (#80): pure line-pruning for JSONL/report logs.
 * Dry-run by default in the CLI; applying keeps the newest N lines and
 * never touches files outside an explicit allowlist of basenames.
 */
export const RETENTION_FILES: Record<string, number> = {
  'agent-sweep-history.jsonl': 500,
  'failures.jsonl': 1000,
  'patch-attempts.jsonl': 2000,
  'route-latency.jsonl': 2000,
};
export function pruneLines(content: string, keep: number): { content: string; removed: number; kept: number } {
  const lines = content.split('\n').filter((l) => l.length > 0);
  if (lines.length <= keep) return { content: lines.join('\n') + (lines.length ? '\n' : ''), removed: 0, kept: lines.length };
  const keptLines = lines.slice(lines.length - keep);
  return { content: keptLines.join('\n') + '\n', removed: lines.length - keep, kept: keep };
}
