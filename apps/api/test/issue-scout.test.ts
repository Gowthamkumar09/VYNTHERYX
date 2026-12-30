import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
