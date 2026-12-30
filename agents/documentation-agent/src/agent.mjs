import fs from 'node:fs';
import path from 'node:path';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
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
  return { score, missing, missing21Sections: missingSections, compliant21: missingSections.length === 0 };
}

export async function runAgent(input = {}) {
  const readmePath = path.resolve(input.readmePath || 'README.md');
  if (!fs.existsSync(readmePath)) return { status: 'failed', error: 'README.md not found' };
  const md = fs.readFileSync(readmePath, 'utf8');
  return { status: 'completed', ...scoreReadme(md) };
}
