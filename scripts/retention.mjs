#!/usr/bin/env node
// Retention drill (#80): dry-run unless --apply. Only allowlisted JSONL
// basenames under reports/ are ever pruned, newest lines kept.
import fs from 'node:fs';
import path from 'node:path';
const KEEP = { 'agent-sweep-history.jsonl': 500, 'failures.jsonl': 1000, 'patch-attempts.jsonl': 2000, 'route-latency.jsonl': 2000 };
const apply = process.argv.includes('--apply');
const root = process.cwd();
let totalRemoved = 0;
for (const [name, keep] of Object.entries(KEEP)) {
  for (const dir of ['reports', 'reports/memory', 'reports/ml']) {
    const file = path.join(root, dir, name);
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    const removed = Math.max(0, lines.length - keep);
    totalRemoved += removed;
    console.log(`${dir}/${name}: ${lines.length} lines, keep ${keep}, prune ${removed}${apply && removed ? ' (applying)' : ''}`);
    if (apply && removed) fs.writeFileSync(file, lines.slice(lines.length - keep).join('\n') + '\n');
  }
}
console.log(apply ? `Pruned ${totalRemoved} line(s).` : `Dry run: ${totalRemoved} line(s) would be pruned. Re-run with --apply.`);
