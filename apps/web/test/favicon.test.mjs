// Google Search favicon eligibility (homepage link tags):
// square raster larger than 48x48; SVG is not in Google's supported
// format list, so the homepage must declare ICO/PNG, including a
// 96x96 PNG (2 x 48, also satisfying the old multiple-of-48 rule).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('homepage favicon: 96x96 PNG + ICO declared, no SVG icon link', () => {
  const html = read('index.html');
  assert.match(html, /rel="icon" type="image\/png" sizes="96x96" href="\/favicon-96x96\.png"/);
  assert.match(html, /rel="icon" href="\/favicon\.ico" sizes="16x16 32x32 48x48"/);
  assert.doesNotMatch(html, /rel="icon" type="image\/svg\+xml"/);
});

test('icon generator emits the 96x96 PNG the homepage declares', () => {
  const gen = read('scripts/generate-icons.mjs');
  assert.match(gen, /'favicon-96x96\.png': png\('96'\)/);
  assert.match(gen, /'favicon\.ico': ico\(\[16, 32, 48\]\)/);
});
