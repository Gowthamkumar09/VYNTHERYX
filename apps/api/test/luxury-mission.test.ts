import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkIssueClosureGuardrails,
  checkPatchGuardrails,
  isWebsiteDesignTask,
} from '../src/engine/patch-guardrails.js';

// Regression for overnight commit 824c845: it closed mission #50 with a
// 16-line test asserting its own mock values and changed no web file.
// That exact patch shape must now be rejected, and the issue must stay
// open until a real apps/web/ diff ships.
const fakePatch = [
  {
    relativePath: 'apps/api/test/luxury-mission.test.ts',
    content: [
      "import { describe, it } from 'node:test';",
      "import assert from 'node:assert';",
      "describe('luxury', () => {",
      "  it('401', () => {",
      "    const mockResponse = { status: 401 };",
      '    assert.strictEqual(mockResponse.status, 401);',
      '  });',
      "  it('layout', () => {",
      "    const layoutConfig = { theme: 'luxury-dark' };",
      "    assert.strictEqual(layoutConfig.theme, 'luxury-dark');",
      '  });',
      '});',
    ].join('\n'),
  },
];

const websiteMission = {
  title:
    '[Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect',
  problem: 'Operator-approved mission: redesign the website.',
  expectedBehavior: 'Web build passes; mobile render checked.',
  acceptanceCriteria: ['Visitors see status; controls need operator token.'],
  category: 'feature',
};

test('anti fake-done: overnight mock-only patch is rejected', () => {
  const res = checkPatchGuardrails(fakePatch, websiteMission);
  assert.equal(res.ok, false);
  const rules = res.violations.map((v) => v.rule);
  assert.ok(rules.includes('self-asserting-test'), rules.join(','));
  assert.ok(rules.includes('website-mission-no-web-diff'), rules.join(','));
  assert.ok(rules.includes('no-relevant-diff'), rules.join(','));
});

test('anti fake-done: website issue cannot close without web diff', () => {
  const closure = checkIssueClosureGuardrails(fakePatch, websiteMission);
  assert.equal(closure.ok, false);
  const docsSlice = checkIssueClosureGuardrails(
    [{ relativePath: 'docs/redesign-notes.md', content: '# Notes' }],
    { ...websiteMission, category: 'research' },
  );
  assert.equal(docsSlice.ok, false);
  assert.ok(
    docsSlice.violations.some(
      (v) => v.rule === 'website-mission-no-web-diff',
    ),
  );
});

test('anti fake-done: real web diff ships, closes only after human screenshot approval', () => {
  const realPatch = [
    {
      relativePath: 'apps/web/src/index.css',
      content: [
        '.luxury { color: #d4af37; }',
        'html, body { overflow-x: clip; }',
        'img, svg { max-width: 100%; }',
        'h1 { line-height: 1.15; }',
        'button { min-height: 44px; }',
        ':focus-visible { outline: 2px solid #e8c874; }',
        '@media (max-width: 768px) { h1 { font-size: 1.5rem; } }',
      ].join('\n'),
    },
    {
      relativePath: 'apps/api/test/web-speed.test.ts',
      content:
        "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nassert.ok(fs.existsSync('apps/web/src/index.css'));",
    },
  ];
  assert.equal(checkPatchGuardrails(realPatch, websiteMission).ok, true);
  // Ships, but the issue stays open (acceptance unchecked) until a
  // human checks screenshots and adds the approval marker.
  const closure = checkIssueClosureGuardrails(realPatch, websiteMission);
  assert.equal(closure.ok, false);
  assert.ok(
    closure.violations.some(
      (v) => v.rule === 'website-mission-no-screenshot-approval',
    ),
  );
  assert.equal(
    checkIssueClosureGuardrails(realPatch, {
      ...websiteMission,
      humanScreenshotApproved: true,
      completionEvidence: {
        diffExists: true, testsPassed: true, typecheckPassed: true,
        buildArtifacts: [{ path: 'apps/web/dist/index.html', bytes: 100, sha256: 'b'.repeat(64) }],
        commitVerifiedOnGithub: true,
      },
    }).ok,
    true,
  );
});

test('anti fake-done: testing tasks may be test-only if test is real', () => {
  const realTest = [
    {
      relativePath: 'apps/api/test/example.test.ts',
      content:
        "import assert from 'node:assert/strict';\nimport { checkPatchGuardrails } from '../src/engine/patch-guardrails.js';\nassert.equal(checkPatchGuardrails([]).ok, true);",
    },
  ];
  const ctx = { title: 'Add guardrail tests', category: 'testing' };
  assert.equal(checkPatchGuardrails(realTest, ctx).ok, true);
  assert.equal(checkIssueClosureGuardrails(realTest, { ...ctx, completionEvidence: { diffExists: true, testsPassed: true, typecheckPassed: true, buildArtifacts: [{ path: 'apps/api/dist/index.js', bytes: 100, sha256: 'c'.repeat(64) }], commitVerifiedOnGithub: true } }).ok, true);
  assert.equal(checkPatchGuardrails(fakePatch, ctx).ok, false);
});

test('website task detection does not fire on backend work', () => {
  assert.equal(isWebsiteDesignTask(websiteMission), true);
  assert.equal(
    isWebsiteDesignTask({
      title: 'Add manifest cache invalidation',
      problem: 'Cache never expires.',
      category: 'feature',
    }),
    false,
  );
  const backend = checkPatchGuardrails(
    [
      {
        relativePath: 'apps/api/src/engine/cache.ts',
        content: 'export const ttlMs = 60000;',
      },
    ],
    { title: 'Add manifest cache invalidation', category: 'feature' },
  );
  assert.equal(backend.ok, true, JSON.stringify(backend.violations));
});
