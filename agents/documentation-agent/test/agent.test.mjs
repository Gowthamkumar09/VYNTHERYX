import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreReadme, REQUIRED_21_SECTIONS } from '../src/agent.mjs';

test('scores README completeness and 21-section compliance', () => {
  assert.equal(scoreReadme('# Hi').score < 50, true);
  const full = '# Title\nDescription\n' + REQUIRED_21_SECTIONS.map((s) => '## ' + s + '\nDetails\n').join('\n') + 'x'.repeat(200);
  const scored = scoreReadme(full);
  assert.equal(scored.score, 100);
  assert.equal(scored.compliant21, true);
});
