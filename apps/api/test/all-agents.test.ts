import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ALL_AGENT_SLUGS,
  buildAgentInputs,
  runAllAgents,
} from '../src/engine/all-agents.js';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..',
);

test('sweep covers exactly the 25 registered agents with real inputs', () => {
  assert.equal(ALL_AGENT_SLUGS.length, 25);
  const inputs = buildAgentInputs(rootDir, {});
  assert.deepEqual(Object.keys(inputs).sort(), [...ALL_AGENT_SLUGS].sort());
  for (const slug of ALL_AGENT_SLUGS) {
    assert.ok(inputs[slug].inputSource.length > 0, `${slug} input source`);
  }
  // No sample/fake defaults: empty context means empty real data.
  assert.deepEqual(inputs['performance-agent'].input.latenciesMs, []);
  assert.deepEqual(inputs['ai-ml-engineer'].input.values, []);
  assert.equal(inputs['product-strategist'].input.impact, 0);
  const depPkgs = inputs['dependency-management-agent'].input.pkgs as unknown[];
  assert.ok(depPkgs.length >= 4, 'root + workspace package.json files scanned');
});

test('every agent is actually invoked on real repo data', async () => {
  const results = await runAllAgents(rootDir, {
    candidateTitle: 'structured logging',
    commitMessages: ['fix: example'],
    metricValues: [10, 20, 30],
    openIssueCount: 3,
  });
  assert.equal(results.length, 25);
  assert.deepEqual(results.map((r) => r.slug), [...ALL_AGENT_SLUGS]);
  for (const r of results) {
    assert.ok(r.summary.length > 0, `${r.slug} produced output`);
    assert.ok(!r.summary.startsWith('error:'), `${r.slug}: ${r.summary}`);
  }
  const perf = results.find((r) => r.slug === 'performance-agent');
  assert.match(perf?.summary ?? '', /"count":1[0-9]/);
});
