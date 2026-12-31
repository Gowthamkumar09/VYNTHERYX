#!/usr/bin/env node
/**
 * Visual regression harness (#113). Two honest modes:
 * 1. Default (no browser download): DOM/CSS snapshot diff of the built
 *    shell — hashes index.html + hashed asset names + og/manifest/sw
 *    presence against docs/visual-baseline.json. Catches shell/markup
 *    regressions, NOT pixel rendering.
 * 2. If Playwright is installed (operator/CI adds it), captures real
 *    screenshots at mobile+desktop widths into visual-snapshots/.
 * Human screenshot approval remains the website gate either way.
 * Usage: node scripts/visual-regression.mjs [--update]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const dist = path.join(root, 'apps/web/dist');
const baselinePath = path.join(root, 'docs/visual-baseline.json');
if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('apps/web/dist/index.html missing — run npm run build first.');
  process.exit(2);
}
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
// Normalise hashed asset names so a content-hash change alone is not a
// visual regression; structure/meta/asset-count changes are.
const normalised = html.replace(/assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{6,}\.(js|css)/g, 'assets/$1');
const snapshot = {
  shellSha256: crypto.createHash('sha256').update(normalised).digest('hex'),
  hasOgImage: /property="og:image"/.test(html),
  hasManifest: /rel="manifest"/.test(html),
  assetRefs: (html.match(/assets\//g) || []).length,
  publicFiles: ['og.svg', 'manifest.webmanifest', 'sw.js', 'favicon.svg'].filter((f) => fs.existsSync(path.join(dist, f))),
};
let playwright = null;
try { playwright = await import('playwright'); } catch { /* optional */ }
if (playwright) {
  const base = process.env.VISUAL_BASE_URL || 'http://127.0.0.1:4310';
  const browser = await playwright.chromium.launch();
  fs.mkdirSync(path.join(root, 'visual-snapshots'), { recursive: true });
  for (const [name, viewport] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
    const page = await browser.newPage({ viewport });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(root, 'visual-snapshots', `${name}.png`), fullPage: true });
    console.log(`screenshot: visual-snapshots/${name}.png`);
  }
  await browser.close();
} else {
  console.log('Playwright not installed: shell-snapshot mode only (no pixel diff).');
}
if (process.argv.includes('--update')) {
  fs.writeFileSync(baselinePath, JSON.stringify(snapshot, null, 2) + '\n');
  console.log(`baseline updated: docs/visual-baseline.json`);
  process.exit(0);
}
if (!fs.existsSync(baselinePath)) { console.error('No baseline. Run with --update after reviewing the shell.'); process.exit(2); }
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
const diffs = Object.keys(snapshot).filter((k) => JSON.stringify(snapshot[k]) !== JSON.stringify(baseline[k]));
if (diffs.length) { console.error(`VISUAL SHELL REGRESSION in: ${diffs.join(', ')} — review, then --update if intended.`); process.exit(1); }
console.log('VISUAL SHELL SNAPSHOT MATCHES BASELINE');
