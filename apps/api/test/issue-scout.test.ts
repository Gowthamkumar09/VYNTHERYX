import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import {
  loadScoutState,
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
        summary: 'Parser drops trailing token.',
        rootCauseHypotheses: ['off-by-one in tokenizer loop'],
        filesToInspect: ['src/parser.ts'],
        fixPlan: ['add failing test', 'fix loop bound'],
        testPlan: ['npm test'],
        risks: ['regression in empty input'],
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
    proposals: [{ issueUrl: issue.url, status: 'draft-awaiting-operator-approval', summary: 'secret draft', rootCauseHypotheses: [], filesToInspect: [], fixPlan: [], testPlan: [], risks: [], createdAt: new Date().toISOString() }],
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
