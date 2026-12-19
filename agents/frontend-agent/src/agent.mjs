import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditFrontendMarkup(html, file = 'index.html') {
  const findings = [];
  if (file.endsWith('.html') && !/name=["']viewport["']/i.test(html)) {
    findings.push({ file, rule: 'responsive-viewport', severity: 'medium', message: 'Missing responsive viewport meta tag.' });
  }
  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    if (!/\balt\s*=/.test(m[1])) {
      findings.push({ file, rule: 'img-alt', severity: 'high', message: 'Image element missing alt attribute.' });
    }
  }
  if (/<html(?![^>]*\blang=)/i.test(html)) {
    findings.push({ file, rule: 'html-lang', severity: 'low', message: 'Root <html> element missing lang attribute.' });
  }
  return findings;
}

export async function runAgent(input = {}) {
  if (input.html) {
    const findings = auditFrontendMarkup(input.html, input.file || 'inline.html');
    return { status: 'completed', findingsCount: findings.length, findings };
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  for (const full of walkSourceFiles(targetDir, /\.(html|tsx|jsx)$/)) {
    findings.push(...auditFrontendMarkup(fs.readFileSync(full, 'utf8'), path.relative(targetDir, full)));
  }
  return { status: 'completed', findingsCount: findings.length, findings };
}
