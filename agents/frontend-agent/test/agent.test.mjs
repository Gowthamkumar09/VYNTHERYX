import test from 'node:test';
import assert from 'node:assert/strict';
import { auditFrontendMarkup } from '../src/agent.mjs';

test('flags missing alt and viewport tags', () => {
  const bad = auditFrontendMarkup('<html><body><img src="x.png"></body></html>', 'index.html');
  assert.equal(bad.length, 3);
  const good = auditFrontendMarkup('<html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><img src="x.png" alt="Logo"></body></html>', 'index.html');
  assert.equal(good.length, 0);
});
