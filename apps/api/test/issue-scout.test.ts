import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import {
  createScoutSolveRun,
  executeScoutSolveRun,
  loadScoutState,
  pickRandomScoutIssue,
  proposeSolution,
  scoreScoutItems,
} from '../src/engine/issue-scout.js';

const item = (over: Record<string, unknown> = {}) => ({
  number: 7,
  title: 'Fix parser edge case',
  html_url: 'https://github.com/acme/lib/issues/7',
  repository_url: 'https://api.github.com/repos/acme/lib',
  labels: [{ name: 'good first issue' }, { name: 'help wanted' }],
  comments: 0,
  updated_at: new Date().toISOString(),
  body: 'x'.repeat(700),
  assignees: [],
  ...over,
});

test('scout filters spam risks: PRs, own repo, claimed, crowded, stale, thin', () => {
  const scored = scoreScoutItems([
    item(),
    item({ pull_request: {} }),
    item({ repository_url: 'https://api.github.com/repos/Gowthamkumar09/VYNTHERYX' }),
    item({ assignees: [{ login: 'someone' }] }),
    item({ comments: 40 }),
    item({ body: 'short' }),
    item({ updated_at: new Date(Date.now() - 200 * 86_400_000).toISOString() }),
  ] as never);
  assert.equal(scored.length, 1);
  assert.equal(scored[0].repo, 'acme/lib');
  assert.ok(scored[0].score >= 80);
});

test('solver proposal is a draft awaiting operator approval, never submitted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-'));
  const gateway = {
    generateJson: async () => ({
      data: {
        summary: 'Parser drops the trailing token at end of input stream.',
        rootCauseHypotheses: ['off-by-one error in the tokenizer loop bound'],
        filesToInspect: ['src/parser.ts'],
        fixPlan: ['add a failing regression test first', 'fix the tokenizer loop bound'],
        testPlan: ['run the full npm test suite'],
        risks: ['regression when input is empty'],
      },
      raw: { tokensIn: 1, tokensOut: 1 },
    }),
  };
  const [issue] = scoreScoutItems([item()] as never);
  const proposal = await proposeSolution(dir, issue, 'body', gateway as never);
  assert.equal(proposal.status, 'draft-awaiting-operator-approval');
  assert.equal(loadScoutState(dir).proposals.length, 1);
});

test('scout GET is public for issues, proposals operator-only, run stays locked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-api-'));
  const [issue] = scoreScoutItems([item()] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues: [issue],
    proposals: [{ issueUrl: issue.url, status: 'draft-awaiting-operator-approval', summary: 'secret draft with a real and specific summary text', rootCauseHypotheses: ['hypothesis with enough detail'], filesToInspect: ['src/parser.ts'], fixPlan: ['first concrete fix step here', 'second concrete fix step here'], testPlan: ['run the regression test suite'], risks: ['a concrete regression risk'], createdAt: new Date().toISOString() }],
    error: null,
  }));
  const { app } = await buildApp({
    configOverrides: { dbPath: ':memory:', apiToken: 'test-secret-token', reportsDir: dir },
    masterKeyBuffer: crypto.randomBytes(32),
    disableScheduler: true,
  });
  try {
    const pub = await app.inject({ method: 'GET', url: '/api/v1/advanced/scout' });
    assert.equal(pub.statusCode, 200);
    assert.equal(pub.json().scout.issues.length, 1);
    assert.equal(pub.json().scout.issues[0].repo, 'acme/lib');
    assert.deepEqual(pub.json().scout.proposals, []);
    const op = await app.inject({
      method: 'GET', url: '/api/v1/advanced/scout',
      headers: { authorization: 'Bearer test-secret-token' },
    });
    assert.equal(op.statusCode, 200);
    assert.equal(op.json().scout.proposals.length, 1);
    const run = await app.inject({ method: 'POST', url: '/api/v1/advanced/scout/run', payload: {} });
    assert.equal(run.statusCode, 401);
  } finally {
    await app.close();
  }
});


test('run picks a random fresh issue and live stages reach awaiting approval', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-solve-'));
  const issues = scoreScoutItems([
    item(),
    item({ number: 8, html_url: 'https://github.com/acme/lib/issues/8', title: 'Second issue' }),
  ] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues, proposals: [], error: null,
  }));
  // random()=0.99 must pick the last fresh issue, proving random selection.
  assert.equal(pickRandomScoutIssue(loadScoutState(dir), () => 0.99)?.number, issues[issues.length - 1].number);
  const { run, alreadyRunning } = createScoutSolveRun(dir, () => 0.99);
  assert.equal(alreadyRunning, false);
  assert.equal(run?.status, 'running');
  assert.equal(run?.stages[0].status, 'done');
  // Double-click guard: second create returns the same active run.
  assert.equal(createScoutSolveRun(dir).alreadyRunning, true);
  const gateway = {
    generateJson: async () => ({
      data: {
        summary: 'Root cause found in the parser loop boundary handling.', rootCauseHypotheses: ['off-by-one error in loop bound'],
        filesToInspect: ['src/parser.ts'], fixPlan: ['write failing test first for the edge', 'fix the loop bound condition'],
        testPlan: ['run the full npm test suite'], risks: ['empty input regression risk'],
      },
      raw: { tokensIn: 1, tokensOut: 1 },
    }),
  };
  const fakeFetch = async () => ({
    ok: true, status: 200, json: async () => ({ body: 'issue body' }),
  });
  const done = await executeScoutSolveRun(dir, run!.id, gateway as never, fakeFetch as never);
  assert.equal(done?.status, 'done');
  assert.ok(done?.stages.every((stage) => stage.status === 'done'));
  const state = loadScoutState(dir);
  assert.equal(state.solveRun?.status, 'done');
  assert.equal(state.proposals.length, 1);
  assert.equal(state.proposals[0].status, 'draft-awaiting-operator-approval');
});

test('solver failure is persisted on the run with a failed stage, not silent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-solve-fail-'));
  const [issue] = scoreScoutItems([item()] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues: [issue], proposals: [], error: null,
  }));
  const { run } = createScoutSolveRun(dir, () => 0);
  const fakeFetch = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const failed = await executeScoutSolveRun(dir, run!.id, {} as never, fakeFetch as never);
  assert.equal(failed?.status, 'failed');
  assert.match(failed?.error ?? '', /HTTP 403/);
  assert.ok(failed?.stages.some((stage) => stage.status === 'failed'));
  assert.equal(loadScoutState(dir).solveRun?.error, failed?.error);
});

const realDraft = {
  summary: 'Keyboard focus is lost because interactive elements lack visible focus styles.',
  rootCauseHypotheses: ['focus-visible styles were never defined for debate controls'],
  filesToInspect: ['src/components/DebateInterface.tsx'],
  fixPlan: ['add failing accessibility test for keyboard focus order', 'add focus-visible styles and roving tabindex'],
  testPlan: ['run accessibility tests and manual keyboard walkthrough'],
  risks: ['tab order changes could confuse existing mouse users'],
};
const emptyDraft = {
  summary: 'ok', rootCauseHypotheses: [], filesToInspect: [], fixPlan: [], testPlan: [], risks: [],
};

test('empty proposal is rejected, retried with gaps, then real draft saved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-retry-'));
  const [issue] = scoreScoutItems([item()] as never);
  let calls = 0;
  const prompts: string[] = [];
  const gateway = {
    generateJson: async (opts: any) => {
      calls += 1;
      prompts.push(opts.messages[0].content);
      assert.ok(opts.jsonSchema.required.includes('fixPlan'));
      return { data: calls === 1 ? emptyDraft : realDraft, raw: { tokensIn: 1, tokensOut: 1 } };
    },
  };
  const proposal = await proposeSolution(dir, issue, 'body', gateway as never);
  assert.equal(calls, 2);
  assert.match(prompts[1], /REJECTED as empty\/incomplete/);
  assert.equal(proposal.fixPlan.length, 2);
  assert.equal(proposal.testPlan.length, 1);
  assert.equal(loadScoutState(dir).proposals.length, 1);
});

test('always-empty proposal fails honestly after 3 attempts, nothing saved, stages not green', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-empty-'));
  const [issue] = scoreScoutItems([item()] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues: [issue],
    // Pre-gate fake draft must be dropped on load, never shown as ready.
    proposals: [{ issueUrl: issue.url, status: 'draft-awaiting-operator-approval', ...emptyDraft, createdAt: new Date().toISOString() }],
    error: null,
  }));
  assert.equal(loadScoutState(dir).proposals.length, 0);
  const { run } = createScoutSolveRun(dir, () => 0);
  let calls = 0;
  const gateway = {
    generateJson: async () => { calls += 1; return { data: emptyDraft, raw: { tokensIn: 1, tokensOut: 1 } }; },
  };
  const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ body: 'issue body' }) });
  const failed = await executeScoutSolveRun(dir, run!.id, gateway as never, fakeFetch as never);
  assert.equal(calls, 3);
  assert.equal(failed?.status, 'failed');
  assert.match(failed?.error ?? '', /empty\/incomplete proposal after 3 attempts/);
  assert.ok(!failed?.stages.some((s) => s.key === 'approval' && s.status === 'done'));
  assert.ok(failed?.stages.some((s) => s.key === 'planning' && s.status === 'failed'));
  assert.equal(loadScoutState(dir).proposals.length, 0);
});
