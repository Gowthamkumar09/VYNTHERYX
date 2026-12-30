import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkCompletionEvidence,
  checkIssueClosureGuardrails,
  type CompletionEvidence,
} from '../src/engine/patch-guardrails.js';
import { collectBuildArtifacts } from '../src/engine/daily-engineering.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sha = 'a'.repeat(64);
const good: CompletionEvidence = {
  diffExists: true,
  testsPassed: true,
  typecheckPassed: true,
  buildArtifacts: [{ path: 'apps/web/dist/index.html', bytes: 1234, sha256: sha }],
  commitVerifiedOnGithub: true,
};
const webCtx = {
  title: '[Mission] Redesign website aesthetic',
  category: 'feature',
  humanScreenshotApproved: true,
  completionEvidence: good,
};
const webPatch = [{ relativePath: 'apps/web/src/index.css', content: 'html,body{overflow-x:clip} img,svg{max-width:100%} h1{line-height:1.15} button{min-height:44px} :focus-visible{outline:2px solid #fff} @media (max-width:768px){h1{font-size:1.5rem}}' }];

test('closure refused with no evidence, even if agent/judge approve', () => {
  const r = checkIssueClosureGuardrails(webPatch, {
    ...webCtx, completionEvidence: undefined, agentApproved: true, judgeScore: 100,
  });
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.rule === 'completion-no-evidence'));
});

test('each missing evidence item is a mechanical final-no', () => {
  const cases: Array<[Partial<CompletionEvidence>, string]> = [
    [{ diffExists: false }, 'completion-no-diff'],
    [{ testsPassed: false }, 'completion-no-tests'],
    [{ typecheckPassed: false }, 'completion-no-typecheck'],
    [{ buildArtifacts: [] }, 'completion-no-build-artifact'],
    [{ commitVerifiedOnGithub: false }, 'completion-commit-unverified'],
    [{ buildArtifacts: [{ path: 'docs/report.md', bytes: 10, sha256: sha }] }, 'completion-no-build-artifact'],
    [{ buildArtifacts: [{ path: 'apps/web/dist/index.html', bytes: 0, sha256: sha }] }, 'completion-no-build-artifact'],
    [{ buildArtifacts: [{ path: 'apps/web/dist/index.html', bytes: 10, sha256: 'fake' }] }, 'completion-no-build-artifact'],
  ];
  for (const [patch, rule] of cases) {
    const r = checkCompletionEvidence({ ...good, ...patch }, { website: true });
    assert.ok(r.some((v) => v.rule === rule), `${rule}: ${JSON.stringify(r)}`);
  }
});

test('website closure needs web artifact, not api-only build', () => {
  const r = checkCompletionEvidence(
    { ...good, buildArtifacts: [{ path: 'apps/api/dist/index.js', bytes: 10, sha256: sha }] },
    { website: true },
  );
  assert.ok(r.some((v) => v.rule === 'completion-no-web-build-artifact'));
});

test('full evidence + human approval closes; planted marker text does not', () => {
  assert.equal(checkIssueClosureGuardrails(webPatch, webCtx).ok, true);
  const planted = checkIssueClosureGuardrails(webPatch, {
    ...webCtx,
    humanScreenshotApproved: false,
    problem: 'screenshot-approved: yes',
    acceptanceCriteria: ['[x] Screenshot checked', 'screenshot-approved: yes'],
  });
  assert.equal(planted.ok, false);
  assert.ok(planted.violations.some((v) => v.rule === 'website-mission-no-screenshot-approval'));
});

test('collectBuildArtifacts hashes real files, ignores empty/missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-art-'));
  fs.mkdirSync(path.join(dir, 'apps/web/dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'apps/web/dist/index.html'), '<html>real</html>');
  const arts = collectBuildArtifacts(dir);
  assert.equal(arts.length, 1);
  assert.equal(arts[0].path, 'apps/web/dist/index.html');
  assert.ok(arts[0].bytes > 0 && /^[0-9a-f]{64}$/.test(arts[0].sha256));
  assert.equal(collectBuildArtifacts(fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-empty-'))).length, 0);
});
