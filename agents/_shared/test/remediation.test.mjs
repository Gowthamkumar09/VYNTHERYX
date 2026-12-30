import assert from 'node:assert/strict';
import test from 'node:test';
import {
  researchRemediation, productRemediation, ideaRemediation,
  performanceRemediation, debuggingRemediation, releaseRemediation,
  architectRemediation,
} from '../remediation.mjs';

test('research brief quotes verbatim and refuses gap-fill', () => {
  const analysis = {
    documents: 1, totalTokens: 20, coverageRatio: 0.5, coverageGaps: ['quantum'],
    keySentences: [{ sentence: 'Cats sleep all day long here now.', source: 'corpus' }],
  };
  const fix = researchRemediation(analysis, 'quantum cats');
  assert.equal(fix.verified, true);
  assert.match(fix.artifact.markdown, /Cats sleep all day long here now\./);
  assert.ok(fix.refused.some((r) => r.rule === 'research-gap-fill'));
  assert.equal(researchRemediation(null).applied.length, 0);
});

test('product memo names cheapest evidence, refuses invented evidence', () => {
  const fix = productRemediation({
    verdict: 'research_further', overallScore: 50, confidence: { level: 'none' },
    evidenceCount: 0, evidenceWeightedScore: null,
    mostSensitiveFactor: { factor: 'feasibility', delta: 10, flipsTo: 'build' },
  });
  assert.match(fix.artifact.markdown, /feasibility/);
  assert.ok(fix.refused.some((r) => r.rule === 'product-evidence'));
});

test('idea duplicate gets merge plan, novel gets differentiation', () => {
  const dup = ideaRemediation({ verdict: 'duplicate', closestMatch: 'AI code review bot', maxSimilarity: 1, containment: 1, sharedTokens: ['ai'], uniquenessScore: 0 }, 'AI code review bot');
  assert.equal(dup.artifact.kind, 'idea-merge-plan');
  const novel = ideaRemediation({ verdict: 'novel', closestMatch: null, maxSimilarity: 0, sharedTokens: [], uniquenessScore: 100 }, 'x');
  assert.equal(novel.artifact.kind, 'idea-differentiation-plan');
});

test('performance plan computes required cut and regression', () => {
  const analysis = {
    minSamples: 5,
    sources: [{ label: 'api', verdict: 'over-budget', budgetCheck: { breaches: [{ metric: 'p95', value: 1000, budgetMs: 500 }] }, telemetry: { count: 6, p95: 1000, outlierCount: 0 } }],
  };
  const baseline = { sources: [{ label: 'api', telemetry: { count: 6, p95: 500 } }] };
  const fix = performanceRemediation(analysis, baseline);
  assert.match(fix.artifact.markdown, />= 50% reduction/);
  assert.match(fix.artifact.markdown, /REGRESSION/);
});

test('debugging playbook anchors frame, refuses frameless', () => {
  const fix = debuggingRemediation([
    { frameless: false, errorType: 'TypeError', likelyCause: 'TypeError', topAppFrame: { file: '/app/a.js', line: 3, functionName: 'run' } },
    { frameless: true, likelyCause: 'unknown', topAppFrame: null },
  ]);
  assert.match(fix.artifact.markdown, /\/app\/a\.js:3/);
  assert.equal(fix.refused.length, 1);
});

test('release checklist refuses invented types', () => {
  const fix = releaseRemediation({
    currentVersion: '1.2.3', nextVersion: '1.2.4', bump: 'patch',
    breakingChanges: [], nonConventional: ['stuff'],
  });
  assert.match(fix.artifact.markdown, /1\.2\.3 -> 1\.2\.4/);
  assert.ok(fix.refused.some((r) => r.rule === 'release-retype'));
});

test('architect breaks cheapest cycle edge, refuses blind rewrite', () => {
  const fix = architectRemediation({
    cycles: [['a.js', 'b.js', 'a.js']],
    godFiles: [],
    modules: [{ file: 'a.js', fanOut: 5 }, { file: 'b.js', fanOut: 1 }],
  });
  assert.match(fix.artifact.markdown, /break b\.js -> a\.js/);
  assert.ok(fix.refused.some((r) => r.rule === 'arch-blind-rewrite'));
  const clean = architectRemediation({ cycles: [], godFiles: [], modules: [] });
  assert.match(clean.artifact.markdown, /No cycles/);
});
