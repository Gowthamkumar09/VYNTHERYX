import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { selectLlmCohort } from '../src/engine/llm-reasoning.js';
import {
  recordSweep,
  sweepHistorySummary,
} from '../src/engine/sweep-history.js';
import type { AgentSweepResult } from '../src/engine/all-agents.js';

function result(slug: string, ok: boolean): AgentSweepResult {
  return {
    slug, ok, latencyMs: 10, inputSource: 'test', summary: '',
    fixApplied: 0, fixRefused: 0, fixVerified: null,
  };
}

test('regressed agents get LLM cohort priority, cap honoured', () => {
  const cohort = selectLlmCohort(0, 3, ['security-agent', 'backend-agent']);
  assert.deepEqual(cohort.slice(0, 2), ['security-agent', 'backend-agent']);
  assert.equal(cohort.length, 3);
  assert.equal(new Set(cohort).size, 3);
});

test('cohort priority ignores unknown slugs and dedupes', () => {
  const cohort = selectLlmCohort(0, 3, ['nope-agent', 'security-agent', 'security-agent']);
  assert.equal(cohort[0], 'security-agent');
  assert.equal(cohort.length, 3);
  assert.equal(new Set(cohort).size, 3);
  assert.ok(!cohort.includes('nope-agent' as never));
});

test('priority beyond cap is truncated, rotation still fills', () => {
  const priority = ['security-agent', 'backend-agent', 'testing-agent', 'research-agent'];
  const cohort = selectLlmCohort(0, 2, priority);
  assert.deepEqual(cohort, ['security-agent', 'backend-agent']);
  const plain = selectLlmCohort(0, 3);
  assert.equal(plain.length, 3);
});

test('sweep-history consumer: regression feeds cohort priority', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-consumer-'));
  recordSweep(dir, [result('security-agent', true), result('backend-agent', true)], 1_000);
  recordSweep(dir, [result('security-agent', true), result('backend-agent', true)], 2_000);
  // Thin history (2 runs): no regression claim yet.
  assert.deepEqual(sweepHistorySummary(dir).regressed, []);
  recordSweep(dir, [result('security-agent', false), result('backend-agent', true)], 3_000);
  const summary = sweepHistorySummary(dir);
  assert.deepEqual(summary.regressed, ['security-agent']);
  const cohort = selectLlmCohort(0, 3, summary.regressed);
  assert.equal(cohort[0], 'security-agent');
});
