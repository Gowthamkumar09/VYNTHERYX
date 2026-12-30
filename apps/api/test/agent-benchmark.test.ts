import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..',
);

// Seeded-fault benchmark: capability is measured in CI, not estimated.
// Every agent must have cases, and the team must stay at/above threshold —
// a regression in any agent's detection fails the build.
test('seeded-fault benchmark: all 25 agents measured, team >= 90', async () => {
  const mod = await import(
    pathToFileURL(path.join(rootDir, 'scripts', 'agent-benchmark.mjs')).href
  );
  const report = await mod.runBenchmark();
  assert.equal(report.agents, 25);
  for (const r of report.results) {
    assert.ok(r.total >= 1, `${r.slug} has benchmark cases`);
  }
  const failures = report.results.flatMap((r: any) =>
    r.cases.filter((c: any) => !c.pass).map((c: any) => `${r.slug}/${c.name}: ${c.detail}`));
  assert.ok(
    report.teamScore >= report.threshold,
    `team ${report.teamScore} < ${report.threshold}\n${failures.join('\n')}`,
  );
});
