import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  readSweepHistory,
  recordSweep,
  sweepHistorySummary,
  sweepTrends,
} from '../src/engine/sweep-history.js';
import type { AgentSweepResult } from '../src/engine/all-agents.js';

function result(slug: string, ok: boolean): AgentSweepResult {
  return {
    slug, ok, latencyMs: 10, inputSource: 'test', summary: '',
    fixApplied: ok ? 1 : 0, fixRefused: 0, fixVerified: ok,
  };
}

test('sweep history records real runs and detects regression/recovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-history-'));
  // Absent history is absent, never invented.
  assert.deepEqual(readSweepHistory(dir), []);
  assert.equal(sweepHistorySummary(dir).runs, 0);

  recordSweep(dir, [result('a-agent', true), result('b-agent', false)], 1_000);
  recordSweep(dir, [result('a-agent', true), result('b-agent', false)], 2_000);
  recordSweep(dir, [result('a-agent', false), result('b-agent', true)], 3_000);

  const rows = readSweepHistory(dir);
  assert.equal(rows.length, 3);
  assert.equal(rows[2].clean, '1/2');

  const summary = sweepHistorySummary(dir);
  assert.equal(summary.runs, 3);
  assert.deepEqual(summary.regressed, ['a-agent']);
  assert.deepEqual(summary.recovered, ['b-agent']);

  const trends = sweepTrends(rows);
  const a = trends.find((t) => t.slug === 'a-agent');
  assert.equal(a?.runs, 3);
  assert.ok(Math.abs((a?.cleanRate ?? 0) - 2 / 3) < 1e-9);
  assert.equal(a?.totalFixApplied, 2);
});

test('sweep history skips malformed rows instead of counting them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-history-'));
  recordSweep(dir, [result('a-agent', true)], 1_000);
  fs.appendFileSync(path.join(dir, 'agent-sweep-history.jsonl'), 'not json\n{"agents":"nope"}\n');
  assert.equal(readSweepHistory(dir).length, 1);
});
