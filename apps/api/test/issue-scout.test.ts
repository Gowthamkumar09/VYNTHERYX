import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import {
  approveAndCommentProposal,
  buildScoutSolverPrompt,
  SCOUT_PROMPT_BUDGETS,
  createScoutSolveRun,
  executeScoutSolveRun,
  fetchRepoGrounding,
  loadScoutState,
  manualHardwareReason,
  maybeAutoCommentProposal,
  pickRandomScoutIssue,
  proposalGaps,
  proposeSolution,
  rejectProposal,
  scoreScoutItems,
} from '../src/engine/issue-scout.js';

const exactFields = (file = 'src/parser.ts') => ({
  exactSolution: `In ${file}, apply the exact boundary fix described in the fix plan so the reported edge case behaves correctly, keeping every other behaviour unchanged and covered by a regression test.`,
  evidence: [{ path: file, detail: 'the boundary condition in this real file causes the reported edge case' }],
  scope: 'complete' as const,
  acceptanceCriteria: [{ criterion: 'reported edge case behaves correctly', addressed: true, how: 'boundary fix plus regression test' }],
});

// Mock GitHub: issue + repo + tree + raw file + comments. No real writes.
function mockGithub(opts: { existingMarker?: string; onComment?: (body: string) => void } = {}) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchFn = async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url: String(url), method, body: init.body });
    const u = String(url);
    const json = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
    if (u.endsWith('/comments') && method === 'POST') {
      const body = JSON.parse(init.body).body as string;
      opts.onComment?.(body);
      return json({ id: 4242, html_url: 'https://github.com/acme/lib/issues/7#issuecomment-4242' }, 201);
    }
    if (u.includes('/comments?')) {
      return json(opts.existingMarker
        ? [{ id: 99, html_url: 'https://github.com/acme/lib/issues/7#issuecomment-99', body: `<!-- vyntheryx-scout:${opts.existingMarker} --> old` }]
        : []);
    }
    if (u.includes('/git/trees/')) return json({ truncated: false, tree: [
      { path: 'src/parser.ts', type: 'blob', size: 120 },
      { path: 'src/index.ts', type: 'blob', size: 80 },
      { path: 'README.md', type: 'blob', size: 50 },
    ] });
    if (u.includes('/contents/')) return { ok: true, status: 200, json: async () => ({}), text: async () => 'export function parse(tokens: string[]) { for (let i = 0; i < tokens.length - 1; i++) emit(tokens[i]); }' };
    if (/\/repos\/acme\/lib$/.test(u)) return json({ default_branch: 'main' });
    if (u.includes('/issues/')) return json({ body: 'parser drops trailing token', state: 'open' });
    return json({}, 404);
  };
  return { fetchFn: fetchFn as never, calls };
}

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
        ...exactFields(),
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
    proposals: [{ issueUrl: issue.url, status: 'draft-awaiting-operator-approval', summary: 'secret draft with a real and specific summary text', ...exactFields(), rootCauseHypotheses: ['hypothesis with enough detail'], filesToInspect: ['src/parser.ts'], fixPlan: ['first concrete fix step here', 'second concrete fix step here'], testPlan: ['run the regression test suite'], risks: ['a concrete regression risk'], createdAt: new Date().toISOString() }],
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
    for (const url of ['/api/v1/advanced/scout/approve-comment', '/api/v1/advanced/scout/reject', '/api/v1/advanced/scout/correction']) {
      const res = await app.inject({ method: 'POST', url, payload: { url: issue.url } });
      assert.equal(res.statusCode, 401, url);
    }
  } finally {
    await app.close();
  }
});


test('run picks random issue, grounds exact solution, auto-comments directly once', async () => {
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
        summary: 'Root cause found in the parser loop boundary handling.', ...exactFields(), rootCauseHypotheses: ['off-by-one error in loop bound'],
        filesToInspect: ['src/parser.ts'], fixPlan: ['write failing test first for the edge', 'fix the loop bound condition'],
        testPlan: ['run the full npm test suite'], risks: ['empty input regression risk'],
      },
      raw: { tokensIn: 1, tokensOut: 1 },
    }),
  };
  let commentedBody = '';
  const { fetchFn, calls } = mockGithub({ onComment: (b) => { commentedBody = b; } });
  const done = await executeScoutSolveRun(dir, run!.id, gateway as never, fetchFn, 'test-token');
  assert.equal(done?.status, 'done');
  assert.ok(done?.stages.every((stage) => stage.status === 'done'));
  assert.deepEqual(done?.stages.map((x) => x.key), ['picked', 'fetching', 'grounding', 'researching', 'verifying', 'approval']);
  assert.ok(done?.stages.every((x) => x.startedAt && x.finishedAt));
  assert.ok((done?.logs ?? []).some((l) => l.stage === 'grounding' && /src\/parser\.ts/.test(l.message)));
  assert.ok((done?.logs ?? []).some((l) => l.stage === 'approval' && /Comment live/.test(l.message)));
  assert.match(done?.stages.at(-1)?.detail ?? '', /Commented directly: https:\/\/github\.com\/acme\/lib\/issues\/7#issuecomment-4242/);
  const state = loadScoutState(dir);
  assert.equal(state.solveRun?.status, 'done');
  assert.equal(state.proposals.length, 1);
  assert.equal(state.proposals[0].status, 'commented');
  assert.equal(state.proposals[0].commentUrl, 'https://github.com/acme/lib/issues/7#issuecomment-4242');
  assert.match(commentedBody, /Exact solution/);
  assert.match(commentedBody, /src\/parser\.ts/);
  assert.match(commentedBody, /vyntheryx-scout:/);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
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
  ...exactFields('src/components/DebateInterface.tsx'),
  rootCauseHypotheses: ['focus-visible styles were never defined for debate controls'],
  filesToInspect: ['src/components/DebateInterface.tsx'],
  fixPlan: ['add failing accessibility test for keyboard focus order', 'add focus-visible styles and roving tabindex'],
  testPlan: ['run accessibility tests and manual keyboard walkthrough'],
  risks: ['tab order changes could confuse existing mouse users'],
};
const emptyDraft = {
  summary: 'ok', exactSolution: '', evidence: [], rootCauseHypotheses: [], filesToInspect: [], fixPlan: [], testPlan: [], risks: [],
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

test('always-empty proposal fails honestly after retries, nothing saved, stages not green', async () => {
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
  const { fetchFn, calls: ghCalls } = mockGithub();
  const failed = await executeScoutSolveRun(dir, run!.id, gateway as never, fetchFn, 'test-token');
  assert.equal(calls, 4);
  assert.equal(ghCalls.filter((c) => c.method === 'POST').length, 0);
  assert.equal(failed?.status, 'failed');
  assert.match(failed?.error ?? '', /No eligible issue could be solved/);
  assert.ok(!failed?.stages.some((s) => s.key === 'approval' && s.status === 'done'));
  assert.ok(failed?.stages.some((s) => s.key === 'researching' && s.status === 'failed'));
  assert.ok((failed?.logs ?? []).length >= 4);
  assert.ok(failed?.logs?.every((l) => !Number.isNaN(Date.parse(l.at))));
  assert.equal(loadScoutState(dir).proposals.length, 0);
});


test('grounding rejects invented paths; kill switch and rate limit hold auto-comment', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-ground-'));
  const [issue] = scoreScoutItems([item()] as never);
  const { fetchFn } = mockGithub();
  const grounding = await fetchRepoGrounding(issue, 'parser trailing token', fetchFn, 't');
  assert.deepEqual(grounding.treePaths, ['src/parser.ts', 'src/index.ts', 'README.md']);
  assert.ok(grounding.files.length >= 1);
  const invented = {
    summary: 'A sufficiently detailed summary of the parser boundary problem here.',
    ...exactFields('tests/collision_test.c'),
    rootCauseHypotheses: ['boundary condition excludes the final token'],
    filesToInspect: ['tests/collision_test.c'],
    fixPlan: ['add a failing regression test first', 'fix the loop boundary condition'],
    testPlan: ['run the full regression test suite'],
    risks: ['empty input could regress if unguarded'],
  };
  assert.ok(proposalGaps(invented, grounding).some((g) => g.includes('invented file path')));
  const gateway = { generateJson: async () => ({ data: {
    summary: 'Parser drops the trailing token at end of input stream.', ...exactFields(),
    rootCauseHypotheses: ['off-by-one error in the tokenizer loop bound'],
    filesToInspect: ['src/parser.ts'],
    fixPlan: ['add a failing regression test first', 'fix the tokenizer loop bound'],
    testPlan: ['run the full npm test suite'], risks: ['regression when input is empty'],
  }, raw: { tokensIn: 1, tokensOut: 1 } }) };
  await proposeSolution(dir, issue, 'body', gateway as never, undefined, grounding);
  const killed = await maybeAutoCommentProposal(dir, issue.url, fetchFn, 't', { env: { VYNTHERYX_SCOUT_AUTO_COMMENT: '0' } });
  assert.equal(killed.autoCommented, false);
  assert.match(killed.reason, /kill switch/);
  // Simulate a recent comment -> rate limit holds the next one.
  const state = loadScoutState(dir);
  state.lastAutoCommentAt = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify(state));
  const limited = await maybeAutoCommentProposal(dir, issue.url, fetchFn, 't', { env: {} });
  assert.equal(limited.autoCommented, false);
  assert.match(limited.reason, /rate limit/);
  assert.equal(loadScoutState(dir).proposals[0].status, 'draft-awaiting-operator-approval');
});

test('comment dedupe via marker and reject persistence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-dedupe-'));
  const [issue] = scoreScoutItems([item()] as never);
  const gateway = { generateJson: async () => ({ data: {
    summary: 'Parser drops the trailing token at end of input stream.', ...exactFields(),
    rootCauseHypotheses: ['off-by-one error in the tokenizer loop bound'],
    filesToInspect: ['src/parser.ts'],
    fixPlan: ['add a failing regression test first', 'fix the tokenizer loop bound'],
    testPlan: ['run the full npm test suite'], risks: ['regression when input is empty'],
  }, raw: { tokensIn: 1, tokensOut: 1 } }) };
  const proposal = await proposeSolution(dir, issue, 'body', gateway as never);
  const { fetchFn, calls } = mockGithub({ existingMarker: proposal.proposalHash });
  const deduped = await approveAndCommentProposal(dir, issue.url, fetchFn, 't');
  assert.equal(deduped.status, 'commented');
  assert.equal(deduped.commentId, 99);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
  assert.throws(() => rejectProposal(dir, issue.url), /Already commented/);
});


test('manual/hardware issues are detected and filtered, platform code bugs are not', () => {
  assert.ok(manualHardwareReason('ลองบน Raspberry Pi 3 ตัวจริง แล้วบอกว่าเห็นอะไร', ['good first issue', 'บอร์ดจริง'], ''));
  assert.ok(manualHardwareReason('Test on real hardware and report', [], ''));
  assert.ok(manualHardwareReason('Boot issue', [], 'Please manually test on a physical device and tell us what you see.'));
  assert.equal(manualHardwareReason('Fix Raspberry Pi 3 UART config in Justfile', ['good first issue'], 'config.txt is not copied to the image'), null);
  const scored = scoreScoutItems([
    item({ title: 'ลองบน Raspberry Pi 3 ตัวจริง แล้วบอกว่าเห็นอะไร', labels: [{ name: 'good first issue' }, { name: 'บอร์ดจริง' }] }),
    item({ number: 9, html_url: 'https://github.com/acme/lib/issues/9' }),
  ] as never);
  assert.deepEqual(scored.map((i) => i.number), [9]);
});

test('malformed model JSON is retried inside proposeSolution, not fatal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-json-retry-'));
  const [issue] = scoreScoutItems([item()] as never);
  let calls = 0;
  const gateway = {
    generateJson: async () => {
      calls += 1;
      if (calls === 1) throw new Error('Model did not return valid JSON: { "summary": "broken');
      return { data: {
        summary: 'Parser drops the trailing token at end of input stream.', ...exactFields(),
        rootCauseHypotheses: 'off-by-one error in the tokenizer loop bound',
        filesToInspect: 'src/parser.ts',
        fixPlan: 'add a failing regression test first; fix the tokenizer loop bound',
        testPlan: ['run the full npm test suite'], risks: ['regression when input is empty'],
      }, raw: { tokensIn: 1, tokensOut: 1 } };
    },
  };
  const proposal = await proposeSolution(dir, issue, 'body', gateway as never);
  assert.equal(calls, 2);
  assert.equal(proposal.fixPlan.length, 2);
  assert.deepEqual(proposal.filesToInspect, ['src/parser.ts']);
});

const goodDraft = () => ({
  summary: 'Parser drops the trailing token at end of input stream.', ...exactFields(),
  rootCauseHypotheses: ['off-by-one error in the tokenizer loop bound'],
  filesToInspect: ['src/parser.ts'],
  fixPlan: ['add a failing regression test first', 'fix the tokenizer loop bound'],
  testPlan: ['run the full npm test suite'], risks: ['regression when input is empty'],
});

test('hardware-only candidate is skipped and another eligible issue is solved + commented', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-hw-skip-'));
  const issues = scoreScoutItems([
    item(),
    item({ number: 8, html_url: 'https://github.com/acme/lib/issues/8', title: 'Second parser issue' }),
  ] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues, proposals: [], error: null,
  }));
  const { run } = createScoutSolveRun(dir, () => 0); // picks issue 7 first
  const gateway = { generateJson: async () => ({ data: goodDraft(), raw: { tokensIn: 1, tokensOut: 1 } }) };
  const base = mockGithub();
  const fetchFn = async (url: string, init: any = {}) => {
    if (String(url).endsWith('/issues/7') && (init.method ?? 'GET') === 'GET') {
      return { ok: true, status: 200, json: async () => ({ body: 'Please test on real Raspberry Pi 3 hardware and report what you see.', state: 'open', title: 'Try it', labels: [{ name: 'บอร์ดจริง' }] }), text: async () => '' };
    }
    return (base.fetchFn as any)(url, init);
  };
  const done = await executeScoutSolveRun(dir, run!.id, gateway as never, fetchFn as never, 'test-token', { random: () => 0 });
  assert.equal(done?.status, 'done');
  assert.equal(done?.number, 8);
  assert.ok((done?.logs ?? []).some((l) => l.stage === 'skipped' && /manual\/hardware|real Raspberry/.test(l.message)));
  assert.equal(base.calls.filter((c) => c.method === 'POST').length, 1);
  assert.match(base.calls.find((c) => c.method === 'POST')?.url ?? '', /issues\/8\/comments/);
  assert.ok(loadScoutState(dir).skippedIssues?.some((x) => x.url.endsWith('/issues/7')));
});

test('solver JSON failure on one candidate picks another eligible issue automatically', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-json-skip-'));
  const issues = scoreScoutItems([
    item(),
    item({ number: 8, html_url: 'https://github.com/acme/lib/issues/8', title: 'Second parser issue' }),
  ] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues, proposals: [], error: null,
  }));
  const { run } = createScoutSolveRun(dir, () => 0);
  const gateway = {
    generateJson: async (opts: any) => {
      if (/Issue #7/.test(opts.messages[0].content)) throw new Error('Model did not return valid JSON: {broken');
      return { data: goodDraft(), raw: { tokensIn: 1, tokensOut: 1 } };
    },
  };
  const { fetchFn, calls } = mockGithub();
  const done = await executeScoutSolveRun(dir, run!.id, gateway as never, fetchFn, 'test-token', { random: () => 0 });
  assert.equal(done?.status, 'done');
  assert.equal(done?.number, 8);
  assert.ok((done?.logs ?? []).some((l) => l.stage === 'skipped'));
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});


test('solver prompt is hard-capped with relevant snippets, not whole files/tree', () => {
  const [issue] = scoreScoutItems([item({ title: 'Turn spreadsheet paste cells into a table' })] as never);
  const filler = Array.from({length: 500}, (_,i)=>`const unrelated${i} = ${i};`).join('\n');
  const grounding = {
    defaultBranch: 'main',
    treePaths: Array.from({length: 500}, (_,i)=>`src/module-${i}.ts`).concat(['src/client/editor.ts']),
    files: Array.from({length: 6}, (_,i)=>({
      path: i === 0 ? 'src/client/editor.ts' : `src/module-${i}.ts`,
      content: `${filler}\nexport function handleSpreadsheetPaste(cells: string[][]) { return makeTable(cells); }\n${filler}`,
    })),
    truncated: false,
  };
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const prompt = buildScoutSolverPrompt(issue, 'spreadsheet paste table '.repeat(500), grounding, attempt);
    assert.ok(prompt.content.length <= SCOUT_PROMPT_BUDGETS[attempt-1].maxPromptChars, `${attempt}: ${prompt.content.length}`);
    assert.equal(prompt.maxOutputTokens, SCOUT_PROMPT_BUDGETS[attempt-1].maxOutputTokens);
    assert.match(prompt.content, /handleSpreadsheetPaste/);
    assert.doesNotMatch(prompt.content, /src\/module-499\.ts/);
  }
});

test('Groq 413 retries with progressively smaller prompt and output cap', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-413-retry-'));
  const [issue] = scoreScoutItems([item()] as never);
  const lengths: number[] = []; const caps: number[] = [];
  let calls = 0;
  const gateway = { generateJson: async (opts: any) => {
    calls += 1; lengths.push(opts.messages[0].content.length); caps.push(opts.maxTokens);
    if (calls < 3) throw new Error('All AI providers failed (Groq (.env)): Groq (.env): OpenAI-compatible API (413): Request too large for model');
    return { data: goodDraft(), raw: { tokensIn: 1, tokensOut: 1 } };
  } };
  const grounding = { defaultBranch:'main', treePaths:['src/parser.ts'], files:[{path:'src/parser.ts', content:'parser '.repeat(3000)}], truncated:false };
  const proposal = await proposeSolution(dir, issue, 'parser '.repeat(1000), gateway as never, undefined, grounding);
  assert.equal(calls, 3);
  assert.ok(lengths[0] > lengths[1] && lengths[1] > lengths[2], lengths.join(','));
  assert.deepEqual(caps, [1800,1400,1000]);
  assert.equal(proposal.filesToInspect[0], 'src/parser.ts');
});

test('persistent 413 on one candidate picks another eligible issue', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-413-skip-'));
  const issues = scoreScoutItems([item(), item({number:8, html_url:'https://github.com/acme/lib/issues/8', title:'Second parser issue'})] as never);
  fs.writeFileSync(path.join(dir,'issue-scout.json'), JSON.stringify({lastRunAt:new Date().toISOString(),query:'q',issues,proposals:[],error:null}));
  const {run} = createScoutSolveRun(dir, () => 0);
  const gateway = { generateJson: async (opts:any) => {
    if (/Issue #7/.test(opts.messages[0].content)) throw new Error('All AI providers failed (Groq): API (413) Request too large');
    return {data:goodDraft(), raw:{tokensIn:1,tokensOut:1}};
  }};
  const {fetchFn,calls} = mockGithub();
  const done = await executeScoutSolveRun(dir, run!.id, gateway as never, fetchFn, 'test-token', {random:()=>0});
  assert.equal(done?.status,'done');
  assert.equal(done?.number,8);
  assert.ok((done?.logs ?? []).some((l)=>l.stage==='skipped' && /too large|413/.test(l.message)));
  assert.equal(calls.filter((c)=>c.method==='POST').length,1);
});

test('strong verifier rejects egg-os style flaws: unit mismatch, invented test, fsck ignored', async () => {
  const { strongVerificationGaps, extractAcceptanceCriteria } = await import('../src/engine/issue-scout.js');
  const grounding = {
    defaultBranch: 'main', truncated: false,
    treePaths: ['programs/fat.h', 'programs/10-files.c', 'programs/pi.py'],
    files: [
      { path: 'programs/fat.h', content: 'struct disk { int root; }; int sd_read(int,int); int sd_write(int,int); void look(int c){ sd_read(at = place(c) + k, shelf); } int find(char*n); int file_write(char*n,char*d,int l);' },
      { path: 'programs/10-files.c', content: 'void ls(){} void cat(){}' },
    ],
  };
  const body = 'Done when: test in programs/pi.py and fsck reports filesystem clean.';
  assert.ok(extractAcceptanceCriteria(body).length >= 1);
  const bad = {
    summary: 'Add rm support to the FAT32 driver and shell command table now.',
    exactSolution: 'In programs/fat.h add static int file_remove(const char *name) that sets entry name and writes sd_write(disk.root + at, shelf). Create programs/10-rm-test.c to test it thoroughly and completely.',
    evidence: [{ path: 'programs/fat.h', detail: 'fat.h has find and file_write but no delete routine at all' }],
    rootCauseHypotheses: ['no delete function exists in the FAT32 driver code'],
    filesToInspect: ['programs/fat.h', 'programs/10-files.c'],
    fixPlan: ['add file_remove implementation to programs/fat.h', 'add rm wrapper in programs/10-files.c'],
    testPlan: ['create programs/10-rm-test.c and run it expecting OK output'],
    risks: ['clusters are not reclaimed leading to space leakage'],
    scope: 'complete' as const,
    acceptanceCriteria: [{ criterion: 'rm command works', addressed: true, how: 'file_remove marks entry deleted' }],
  };
  const gaps = strongVerificationGaps(bad as never, grounding as never, body);
  assert.ok(gaps.some((g) => /mixes units/.test(g)), gaps.join('; '));
  assert.ok(gaps.some((g) => /invented path/.test(g)), gaps.join('; '));
  assert.ok(gaps.some((g) => /fsck/.test(g)), gaps.join('; '));
  assert.ok(gaps.some((g) => /test route/.test(g)), gaps.join('; '));
});

test('correction comment posts once with marker dedupe', async () => {
  const { postCorrectionComment } = await import('../src/engine/issue-scout.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-corr-'));
  const [issue] = scoreScoutItems([item()] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: null, query: 'q', issues: [issue], error: null,
    proposals: [{ issueUrl: issue.url, status: 'commented', commentUrl: 'https://github.com/acme/lib/issues/7#issuecomment-1',
      summary: 'Parser drops the trailing token at end of input stream.', ...exactFields(),
      rootCauseHypotheses: ['off-by-one error in loop bound'], filesToInspect: ['src/parser.ts'],
      fixPlan: ['write failing test first for the edge', 'fix the loop bound condition'],
      testPlan: ['run the full npm test suite'], risks: ['empty input regression risk'], createdAt: new Date().toISOString() }],
  }));
  let posts = 0; let body = '';
  const { fetchFn } = mockGithub({ onComment: (b) => { posts += 1; body = b; } });
  const p1 = await postCorrectionComment(dir, issue.url, 'Correction: the earlier exact solution wording was overstated and details need fixing.', fetchFn, 'tok');
  assert.ok(p1.correctionCommentUrl);
  assert.match(body, /vyntheryx-scout-correction:/);
  const p2 = await postCorrectionComment(dir, issue.url, 'Correction again with enough text to pass length check.', fetchFn, 'tok');
  assert.equal(posts, 1);
  assert.equal(p2.correctionCommentUrl, p1.correctionCommentUrl);
});

test('targeted propose run solves only the clicked issue, never switches candidate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-targeted-'));
  const issues = scoreScoutItems([
    item(),
    item({ number: 8, html_url: 'https://github.com/acme/lib/issues/8', title: 'Second issue' }),
  ] as never);
  fs.writeFileSync(path.join(dir, 'issue-scout.json'), JSON.stringify({
    lastRunAt: new Date().toISOString(), query: 'q', issues, proposals: [], error: null,
  }));
  assert.equal(createScoutSolveRun(dir, () => 0, 'https://github.com/acme/lib/issues/999').run, null);
  const { run, alreadyRunning } = createScoutSolveRun(dir, () => 0, issues[1].url);
  assert.equal(alreadyRunning, false);
  assert.equal(run?.targeted, true);
  assert.equal(run?.number, 8);
  assert.equal(run?.stages[0].label, 'Selected issue');
  // A skip-class failure (404) on a random run would pick issue 7;
  // a targeted run must fail on the clicked issue instead.
  const fakeFetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  const failed = await executeScoutSolveRun(dir, run!.id, {} as never, fakeFetch as never);
  assert.equal(failed?.status, 'failed');
  assert.equal(failed?.number, 8);
  assert.match(failed?.error ?? '', /Selected issue could not be solved/);
  assert.equal(loadScoutState(dir).proposals.length, 0);
});
