import test from 'node:test';
import assert from 'node:assert/strict';
import { auditFrontendMarkup } from '../src/agent.mjs';

test('flags missing alt and viewport tags', () => {
  const bad = auditFrontendMarkup('<html><body><img src="x.png"></body></html>', 'index.html');
  assert.equal(bad.length, 3);
  const good = auditFrontendMarkup('<html lang="en"><head><meta name="viewport" content="width=device-width"></head><body><img src="x.png" alt="Logo"></body></html>', 'index.html');
  assert.equal(good.length, 0);
});

test('a11y: button type, form label, aria, heading order, inline styles', () => {
  const html = [
    '<html lang="en"><head><meta name="viewport" content="width=device-width"></head><body>',
    '<h2 style="color:red">Section</h2>',
    '<h4>Skipped level</h4>',
    '<button style="margin:0">Save</button>',
    '<input type="text" placeholder="Name">',
    '<span role="img">icon</span>',
    '<img src="x.png" alt="">',
    '</body></html>',
  ].join('\n');
  const findings = auditFrontendMarkup(html, 'index.html');
  const rules = findings.map((f) => f.rule);
  for (const rule of ['button-type', 'form-label', 'aria-img-label', 'img-alt-empty']) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.equal(rules.filter((r) => r === 'heading-order').length, 2); // first not h1 + skip
  const inline = findings.find((f) => f.rule === 'inline-style');
  assert.match(inline.message, /^2 inline style/);
  assert.equal(findings.find((f) => f.rule === 'button-type').line, 4);

  const good = '<html lang="en"><head><meta name="viewport" content="x"></head><body>'
    + '<h1>Title</h1><h2>Sub</h2><button type="button">Ok</button>'
    + '<label for="n">Name</label><input id="n" type="text">'
    + '<label>Wrapped <input type="email"></label>'
    + '<input type="search" aria-label="Search"></body></html>';
  assert.deepEqual(auditFrontendMarkup(good, 'index.html'), []);
});
