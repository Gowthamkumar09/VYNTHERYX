import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  appendAttempt,
  heuristicScore,
  isExecutedTestPath,
  judgeCandidates,
  judgePatch,
  loadAttempts,
  orderTasksByScore,
  patchFeatures,
  trainPatchModel,
  type PatchAttemptRow,
} from '../src/engine/patch-ml.js';

const row = (partial: Partial<PatchAttemptRow> = {}): PatchAttemptRow => ({
  ts: '2026-12-26T00:00:00.000Z',
  dateIst: '2026-12-26',
  issueNumber: 1,
  category: 'bug',
  priority: 'high',
  agent: 'Backend Agent',
  providerId: 'env_groq',
  model: 'openai/gpt-oss-120b',
  attempt: 0,
  targetFiles: 2,
  acceptanceCriteria: 2,
  problemChars: 300,
  filesChanged: 2,
  diffLines: 40,
  hasTestFile: true,
  testPathValid: true,
  touchesWorkflow: false,
  touchesSecretPath: false,
  guardrailOk: true,
  guardrailViolations: 0,
  judgeScore: 80,
  judgeVerdict: 'pass',
  judgeProvider: 'env_openrouter',
  judgeIsGlimmer: false,
  predictedScore: 0.5,
  predictedBy: 'heuristic',
  testsPassed: true,
  outcome: 1,
  failureStage: 'none',
  trainable: true,
  durationMs: 1000,
  ...partial,
});

test('patch features measure without storing content', () => {
  const f = patchFeatures(
    [
      { relativePath: 'apps/api/src/x.ts', content: 'a\nb\nc' },
      { relativePath: 'apps/api/test/x.test.ts', content: 'test' },
      { relativePath: '.github/workflows/daily.yml', content: 'x' },
    ],
    new Map([['apps/api/src/x.ts', 'a\nb']]),
  );
  assert.equal(f.filesChanged, 3);
  assert.equal(f.hasTestFile, true);
  assert.equal(f.testPathValid, true);
  assert.equal(f.touchesWorkflow, true);
  assert.ok(isExecutedTestPath('agents/_shared/test/a.test.mjs'));
  assert.equal(isExecutedTestPath('test/a.test.mjs'), false);
});

test('heuristic prefers executed tests and penalises workflow touches', () => {
  const base = {
    category: 'bug', priority: 'high', targetFiles: 2,
    acceptanceCriteria: 2, problemChars: 300, filesChanged: 2, diffLines: 40,
  };
  const good = heuristicScore({ ...base, hasTestFile: true, testPathValid: true }, []);
  const badTest = heuristicScore({ ...base, hasTestFile: true, testPathValid: false }, []);
  const workflow = heuristicScore({ ...base, touchesWorkflow: true }, []);
  assert.ok(good > badTest);
  assert.ok(good > workflow);
});

test('no training below 200 real rows; learnable pattern beats baseline', () => {
  assert.equal(trainPatchModel(Array.from({ length: 50 }, () => row())), null);
  // Synthetic ONLY to prove the trainer; production rows are real attempts.
  const rows: PatchAttemptRow[] = [];
  for (let i = 0; i < 240; i++) {
    const win = i % 2 === 0;
    rows.push(row({
      ts: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
      outcome: win ? 1 : 0,
      hasTestFile: win,
      testPathValid: win,
      judgeScore: win ? 90 : 20,
      guardrailViolations: win ? 0 : 2,
      diffLines: win ? 30 : 500,
    }));
  }
  const model = trainPatchModel(rows);
  assert.ok(model);
  assert.equal(model.rowsUsed, 240);
  assert.ok(model.metrics.accuracy > model.metrics.baselineAccuracy);
  assert.ok(model.metrics.auc > 0.9);
  assert.equal(model.usable, true);
});

test('ordering keeps priority tiers, scores inside tier', () => {
  const tasks = [
    { title: 'low-good', category: 'feature', priority: 'low', targetFiles: 1, acceptanceCriteria: 3, problemChars: 400, hasTestTarget: true },
    { title: 'crit', category: 'security', priority: 'critical', targetFiles: 3, acceptanceCriteria: 1, problemChars: 100, hasTestTarget: false },
    { title: 'high-good', category: 'bug', priority: 'high', targetFiles: 1, acceptanceCriteria: 3, problemChars: 400, hasTestTarget: true },
    { title: 'high-bad', category: 'bug', priority: 'high', targetFiles: 4, acceptanceCriteria: 0, problemChars: 50, hasTestTarget: false },
  ];
  const ordered = orderTasksByScore(tasks, null, []);
  assert.equal(ordered[0].title, 'crit');
  assert.equal(ordered[1].title, 'high-good');
  assert.equal(ordered[3].title, 'low-good');
});

test('attempt log round-trips as jsonl', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'patch-ml-'));
  appendAttempt(dir, row());
  appendAttempt(dir, row({ outcome: 0, failureStage: 'verify' }));
  const rows = loadAttempts(dir);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].failureStage, 'verify');
  assert.equal(JSON.stringify(rows).includes('content'), false);
});

test('judge candidates: HF Glimmer first, OpenRouter free fallback labelled', () => {
  const cands = judgeCandidates({
    HUGGINGFACE_API_KEY: 'x',
    OPENROUTER_API_KEY: 'y',
  } as NodeJS.ProcessEnv);
  assert.equal(cands[0].providerId, 'env_huggingface');
  assert.equal(cands[0].model, 'meta-models/Muse-Glimmer-1.5-30B');
  assert.equal(cands[0].isGlimmer, true);
  assert.equal(cands[1].model, 'openrouter/free');
  assert.equal(cands[1].isGlimmer, false);
  assert.deepEqual(judgeCandidates({} as NodeJS.ProcessEnv), []);
});

test('judge falls through HF failure to OpenRouter, clamps score', async () => {
  const gateway = {
    async generateJson<T>(opts: { providerId?: string | null }) {
      if (opts.providerId === 'env_huggingface') {
        throw new Error('402 payment required');
      }
      return {
        data: { score: 140, verdict: 'pass', reasons: ['ok'] } as T,
        provider: { id: 'env_openrouter' },
      };
    },
  };
  const verdict = await judgePatch(
    gateway,
    {
      title: 't', problem: 'p', expectedBehavior: 'e',
      files: [{ relativePath: 'a.ts', content: 'x' }],
      guardrailSummary: 'passed',
    },
    { HUGGINGFACE_API_KEY: 'x', OPENROUTER_API_KEY: 'y' } as NodeJS.ProcessEnv,
  );
  assert.ok(verdict);
  assert.equal(verdict.score, 100);
  assert.equal(verdict.providerId, 'env_openrouter');
  assert.equal(verdict.isGlimmer, false);
  const off = await judgePatch(
    gateway,
    { title: 't', problem: 'p', expectedBehavior: 'e', files: [], guardrailSummary: '' },
    { VYNTHERYX_GLIMMER_JUDGE: '0', OPENROUTER_API_KEY: 'y' } as NodeJS.ProcessEnv,
  );
  assert.equal(off, null);
});
