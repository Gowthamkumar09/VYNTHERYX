import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreOpportunityMatrix } from '../src/agent.mjs';

test('scores high-feasibility high-impact opportunities as build', () => {
  const high = scoreOpportunityMatrix({ impact: 90, frequency: 85, severity: 80, feasibility: 90, complexity: 25, securityRisk: 10 });
  assert.equal(high.verdict, 'build');
  assert.ok(high.overallScore >= 65);
  const unfeasible = scoreOpportunityMatrix({ impact: 90, feasibility: 20 });
  assert.equal(unfeasible.verdict, 'reject');
});

test('no evidence means no confidence and no evidence-weighted score', () => {
  const res = scoreOpportunityMatrix({ impact: 50 });
  assert.equal(res.evidenceCount, 0);
  assert.deepEqual(res.confidence, { level: 'none', value: 0 });
  assert.equal(res.evidenceWeightedScore, null);
  assert.ok(res.assumptions.some((a) => a.includes('complexity not supplied; assumed 35')));
  assert.ok(res.assumptions.some((a) => a.includes('securityRisk not supplied; assumed 15')));
});

test('evidence-weighted score and confidence come from supplied evidence', () => {
  const res = scoreOpportunityMatrix({
    impact: 80, frequency: 80, severity: 80, feasibility: 80, complexity: 20, securityRisk: 10,
    evidence: [{ score: 80, weight: 3, note: 'interviews' }, { score: 40, weight: 1, note: 'survey' }],
  });
  assert.equal(res.evidenceWeightedScore, 70);
  assert.equal(res.evidenceCount, 2);
  assert.deepEqual(res.confidence, { level: 'medium', value: 0.5 });
  const counted = scoreOpportunityMatrix({ impact: 80, feasibility: 80, evidenceCount: 8 });
  assert.equal(counted.confidence.level, 'very_high');
  assert.equal(counted.evidenceWeightedScore, null);
});

test('sensitivity names the single-factor change that flips the verdict', () => {
  const res = scoreOpportunityMatrix({ impact: 80, frequency: 80, severity: 80, feasibility: 50, complexity: 35, securityRisk: 15 });
  assert.equal(res.verdict, 'research_further');
  const feasibility = res.sensitivity.find((s) => s.factor === 'feasibility');
  assert.deepEqual(
    { delta: feasibility.flip.delta, flipsTo: feasibility.flip.flipsTo },
    { delta: 10, flipsTo: 'build' },
  );
  assert.equal(Math.abs(res.mostSensitiveFactor.delta), 10);

  const rejected = scoreOpportunityMatrix({ impact: 90, frequency: 85, severity: 80, feasibility: 20, complexity: 25, securityRisk: 10 });
  const flip = rejected.sensitivity.find((s) => s.factor === 'feasibility').flip;
  assert.equal(flip.delta, 15);
  assert.equal(flip.toValue, 35);
});
