#!/usr/bin/env node
/**
 * Lightweight mutation testing (#119): mutate operators in small pure
 * modules, run the targeted test file, count killed mutants. This is
 * a bounded local score over the listed targets — not a full-suite
 * mutation score (Stryker-class tooling remains future work).
 * Requires a prior build (tests import compiled dist via tsx? No —
 * api tests run on ts source through the workspace test runner).
 * Usage: node scripts/mutation-test.mjs [maxMutants]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const TARGETS = [
  { file: 'apps/api/src/observability.ts', tests: ['apps/api/test/slice3-observability.test.ts', 'apps/api/test/slice5-roadmap.test.ts'] },
  { file: 'apps/api/src/security/prompt-fencing.ts', tests: ['apps/api/test/slice3-observability.test.ts', 'apps/api/test/slice5-roadmap.test.ts'] },
];
const MUTATIONS = [
  [/===/g, '!=='], [/!==/g, '==='], [/>=/g, '>'], [/<=/g, '<'], [/&&/g, '||'],
];
const maxMutants = Math.min(40, Math.max(1, Number(process.argv[2]) || 12));
let attempted = 0, killed = 0;
for (const target of TARGETS) {
  const full = path.join(root, target.file);
  const original = fs.readFileSync(full, 'utf8');
  outer: for (const [pattern, replacement] of MUTATIONS) {
    let match;
    const re = new RegExp(pattern.source, 'g');
    while ((match = re.exec(original)) !== null) {
      if (attempted >= maxMutants) break outer;
      // Skip mutations inside comments/strings on the same line (cheap guard).
      const lineStart = original.lastIndexOf('\n', match.index) + 1;
      const linePrefix = original.slice(lineStart, match.index);
      if (linePrefix.includes('//') || linePrefix.includes('*')) continue;
      const mutated = original.slice(0, match.index) + replacement + original.slice(match.index + match[0].length);
      fs.writeFileSync(full, mutated);
      attempted++;
      try {
        execFileSync(process.execPath, ['--import', 'tsx', '--test', ...target.tests], { cwd: root, stdio: 'pipe', timeout: 180_000, env: { ...process.env } });
        console.log(`SURVIVED ${target.file} ${match[0]}->${replacement} @${match.index}`);
      } catch {
        killed++;
        console.log(`killed   ${target.file} ${match[0]}->${replacement} @${match.index}`);
      } finally {
        fs.writeFileSync(full, original);
      }
    }
  }
}
console.log(`Mutation score (bounded targets): ${killed}/${attempted} killed${attempted ? ` = ${Math.round((killed / attempted) * 100)}%` : ''}`);
if (attempted === 0) process.exit(2);
