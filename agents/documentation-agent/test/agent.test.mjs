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

test('missing sections cap the score below 100', () => {
  const partial = '# Title\ninstall usage test license\n' + 'x'.repeat(400);
  const scored = scoreReadme(partial);
  assert.ok(scored.score < 100, `score ${scored.score}`);
  assert.equal(REQUIRED_21_SECTIONS.length, 21);
});

import { auditMarkdown } from '../src/agent.mjs';

test('markdown audit: broken relative links, fence language, heading structure', () => {
  const md = [
    '# Title', '# Second title', '### Skipped',
    '[guide](docs/guide.md)', '[missing](docs/nope.md)',
    '[web](https://example.com)', '[anchor](#title)',
    '```', 'npm test', '```', '```bash', 'npm run build', '```',
  ].join('\n');
  const audit = auditMarkdown(md, { exists: (rel) => rel === 'docs/guide.md' });
  assert.deepEqual(audit.brokenLinks, [{ target: 'docs/nope.md', line: 5 }]);
  assert.equal(audit.linksChecked, 2);
  assert.ok(audit.findings.some((f) => f.rule === 'code-fence-language' && f.line === 8));
  assert.ok(audit.findings.some((f) => f.rule === 'heading-structure' && /2 H1/.test(f.message)));
  assert.ok(audit.findings.some((f) => f.rule === 'heading-structure' && /skips/.test(f.message)));
  // Without an existence check, relative links are unchecked, not assumed.
  const unchecked = auditMarkdown(md);
  assert.equal(unchecked.linksUnchecked, 2);
  assert.deepEqual(unchecked.brokenLinks, []);
  assert.ok(scoreReadme(md).audit);
});
