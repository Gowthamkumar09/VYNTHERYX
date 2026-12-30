import fs from 'node:fs';
import path from 'node:path';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixMarkdown, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export const REQUIRED_21_SECTIONS = [
  'overview',
  'getting started',
  'problem statement',
  'proposed solution',
  'key features',
  'technology stack',
  'architecture',
  'directory structure',
  'installation',
  'configuration',
  'environment variables',
  'execution',
  'usage',
  'api',
  'testing',
  'demo',
  'security',
  'limitations',
  'future improvements',
  'contributing',
  'license',
];

/**
 * Structural markdown audit: broken relative links/images, code fences
 * without a language, and heading structure (multiple H1, skipped levels).
 * Relative links are only judged when an existence check is possible
 * (`exists(relPath)` callback or `baseDir` on disk); otherwise they are
 * counted as unchecked, never assumed broken or fine.
 */
export function auditMarkdown(markdown, { baseDir = null, exists = null } = {}) {
  const md = String(markdown ?? '');
  const lines = md.split(/\r?\n/);
  const findings = [];
  const add = (rule, severity, line, message) => findings.push({ rule, severity, line, message });

  const headings = [];
  let inFence = false;
  let fenceStart = 0;
  lines.forEach((line, i) => {
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceStart = i + 1;
        if (!fence[2]) {
          add('code-fence-language', 'low', i + 1, 'Code fence has no language tag; add one (e.g. ```bash) for highlighting and tooling.');
        }
      } else inFence = false;
      return;
    }
    if (inFence) return;
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) headings.push({ level: h[1].length, text: h[2], line: i + 1 });
  });
  if (inFence) add('code-fence-unclosed', 'medium', fenceStart, 'Code fence opened here is never closed.');

  if (headings.length && headings[0].level !== 1) {
    add('heading-structure', 'medium', headings[0].line, `First heading is H${headings[0].level} ("${headings[0].text}"), not H1.`);
  }
  const h1s = headings.filter((h) => h.level === 1);
  if (h1s.length > 1) {
    add('heading-structure', 'low', h1s[1].line, `Document has ${h1s.length} H1 headings; keep one title H1.`);
  }
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level > headings[i - 1].level + 1) {
      add('heading-structure', 'medium', headings[i].line,
        `Heading level skips H${headings[i - 1].level} -> H${headings[i].level} at "${headings[i].text}".`);
    }
  }

  const canCheck = typeof exists === 'function' || Boolean(baseDir);
  const checkExists = (rel) => (typeof exists === 'function'
    ? exists(rel)
    : fs.existsSync(path.resolve(baseDir, rel)));
  let linksChecked = 0;
  let linksUnchecked = 0;
  const brokenLinks = [];
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const [, bang, text, target] = m;
      if (!text.trim() && !bang) add('empty-link-text', 'low', i + 1, `Link to ${target} has empty link text.`);
      if (/^(https?:|mailto:|tel:|#|data:)/i.test(target)) continue;
      const rel = decodeURIComponent(target.split('#')[0].split('?')[0]);
      if (!rel) continue;
      if (!canCheck) { linksUnchecked += 1; continue; }
      linksChecked += 1;
      if (!checkExists(rel)) {
        brokenLinks.push({ target, line: i + 1 });
        add('broken-relative-link', 'high', i + 1, `Relative ${bang ? 'image' : 'link'} target does not exist: ${target}`);
      }
    }
  });

  return { findings, headings, brokenLinks, linksChecked, linksUnchecked };
}

export function scoreReadme(markdown) {
  let score = 0;
  const missing = [];
  // Base quality is half the score; required-section coverage is the other
  // half, so a README missing sections can never score 100.
  if (markdown.length >= 300) score += 13; else missing.push('Expand README content (>=300 chars)');
  if (/^#\s+/m.test(markdown)) score += 10; else missing.push('Add H1 heading');
  if (/install|setup/i.test(markdown)) score += 10; else missing.push('Add Installation section');
  if (/usage|example|api/i.test(markdown)) score += 10; else missing.push('Add Usage / API examples');
  if (/test|license/i.test(markdown)) score += 7; else missing.push('Document Tests & License');
  const lower = markdown.toLowerCase();
  const missingSections = REQUIRED_21_SECTIONS.filter((s) => !lower.includes(s));
  const present = REQUIRED_21_SECTIONS.length - missingSections.length;
  score += Math.round((present / REQUIRED_21_SECTIONS.length) * 50);
  return { score, missing, missing21Sections: missingSections, compliant21: missingSections.length === 0, audit: auditMarkdown(markdown) };
}

export async function runAgent(input = {}) {
  if (typeof input.markdown === 'string') {
    const audit = auditMarkdown(input.markdown);
    const result = { status: 'completed', ...scoreReadme(input.markdown), audit };
    if (input.fix) {
      const fix = autofixMarkdown(input.markdown);
      result.fix = { ...fix, verification: verifyFix(audit.findings, auditMarkdown(fix.fixedSource).findings, fix.applied) };
    }
    return result;
  }
  const readmePath = path.resolve(input.readmePath || 'README.md');
  if (!fs.existsSync(readmePath)) return { status: 'failed', error: 'README.md not found' };
  const md = fs.readFileSync(readmePath, 'utf8');
  // Re-audit with the README's directory so relative links are really checked.
  const audit = auditMarkdown(md, { baseDir: path.dirname(readmePath) });
  const result = { status: 'completed', ...scoreReadme(md), audit };
  if (input.fix) {
    const fix = autofixMarkdown(md);
    result.fix = { ...fix, verification: verifyFix(audit.findings, auditMarkdown(fix.fixedSource, { baseDir: path.dirname(readmePath) }).findings, fix.applied) };
  }
  return result;
}
