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
