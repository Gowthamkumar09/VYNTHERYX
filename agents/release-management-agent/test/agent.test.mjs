import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextSemver } from '../src/agent.mjs';

test('computes deterministic SemVer bump from commit history', () => {
  assert.equal(computeNextSemver('1.2.3', ['fix: bug']).nextVersion, '1.2.4');
  assert.equal(computeNextSemver('1.2.3', ['feat: module', 'fix: bug']).nextVersion, '1.3.0');
  assert.equal(computeNextSemver('1.2.3', ['feat!: breaking api']).nextVersion, '2.0.0');
});
