import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixRefusalOnly } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// Conventional Commits parsing, breaking-change detection and a changelog
// draft built only from the supplied commits (nothing is invented for
// missing history). computeNextSemver keeps its original return contract.

const COMMIT_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/;
const KNOWN_TYPES = new Set(['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'security', 'revert']);

export function parseConventionalCommit(commit) {
  const message = typeof commit === 'string' ? commit : String(commit?.message || '');
  const sha = typeof commit === 'object' && commit ? commit.sha || commit.hash || null : null;
  const [subject = '', ...bodyLines] = message.split(/\r?\n/);
  const body = bodyLines.join('\n').trim();
  const m = subject.trim().match(COMMIT_RE);
  const breakingFooter = bodyLines
    .map((l) => l.match(/^BREAKING[ -]CHANGE:\s*(.*)$/))
    .find(Boolean);
  if (!m) {
    return {
      sha, subject: subject.trim(), body, conventional: false, type: null, scope: null,
      description: subject.trim(), breaking: Boolean(breakingFooter),
      breakingNote: breakingFooter ? breakingFooter[1] : null,
    };
  }
  const [, type, scope, bang, description] = m;
  return {
    sha,
    subject: subject.trim(),
    body,
    conventional: KNOWN_TYPES.has(type),
    type,
    scope: scope || null,
    description: description.trim(),
    breaking: Boolean(bang || breakingFooter),
    breakingNote: breakingFooter ? breakingFooter[1] : bang ? description.trim() : null,
  };
}

export function parseCommits(commits = []) {
  return (Array.isArray(commits) ? commits : []).map(parseConventionalCommit);
}

export function computeNextSemver(currentVersion = '1.0.0', commits = []) {
  const parts = String(currentVersion).replace(/^v/, '').split('.').map(Number);
  let [maj, min, pat] = [parts[0] || 1, parts[1] || 0, parts[2] || 0];
  const parsed = parseCommits(commits);
  let bump = 'none';
  if (parsed.some((c) => c.breaking)) bump = 'major';
  else if (parsed.some((c) => c.type === 'feat')) bump = 'minor';
  else if (parsed.some((c) => ['fix', 'perf', 'security'].includes(c.type))) bump = 'patch';

  if (bump === 'major') { maj += 1; min = 0; pat = 0; }
  else if (bump === 'minor') { min += 1; pat = 0; }
  else if (bump === 'patch') { pat += 1; }

  const counts = {};
  for (const c of parsed) counts[c.type || 'non-conventional'] = (counts[c.type || 'non-conventional'] || 0) + 1;
  return {
    currentVersion,
    nextVersion: `${maj}.${min}.${pat}`,
    bump,
    breakingChanges: parsed.filter((c) => c.breaking).map((c) => ({ subject: c.subject, note: c.breakingNote })),
    commitCounts: counts,
    nonConventional: parsed.filter((c) => !c.conventional).map((c) => c.subject),
  };
}

const CHANGELOG_SECTIONS = [
  ['feat', 'Added'],
  ['fix', 'Fixed'],
  ['security', 'Security'],
  ['perf', 'Performance'],
  ['refactor', 'Changed'],
  ['docs', 'Documentation'],
  ['revert', 'Reverted'],
];

export function draftChangelog(commits = [], options = {}) {
  const parsed = parseCommits(commits);
  const version = options.version || options.nextVersion || null;
  const date = options.date || null;
  const heading = version ? `## ${version}${date ? ` - ${date}` : ''}` : '## Unreleased';
  const lines = [heading, ''];
  if (!parsed.length) {
    lines.push('_No commits supplied; nothing to draft._');
    return { markdown: lines.join('\n'), sections: {}, breakingChanges: [], commitCount: 0 };
  }
  const sections = {};
  const breaking = parsed.filter((c) => c.breaking);
  if (breaking.length) {
    sections['Breaking changes'] = breaking.map((c) => c.breakingNote || c.description);
    lines.push('### Breaking changes', '');
    for (const c of breaking) lines.push(`- ${c.scope ? `**${c.scope}:** ` : ''}${c.breakingNote || c.description}`);
    lines.push('');
  }
  const grouped = new Set();
  for (const [type, title] of CHANGELOG_SECTIONS) {
    const entries = parsed.filter((c) => c.type === type);
    if (!entries.length) continue;
    entries.forEach((c) => grouped.add(c));
    sections[title] = entries.map((c) => c.description);
    lines.push(`### ${title}`, '');
    for (const c of entries) lines.push(`- ${c.scope ? `**${c.scope}:** ` : ''}${c.description}${c.sha ? ` (${String(c.sha).slice(0, 7)})` : ''}`);
    lines.push('');
  }
  const other = parsed.filter((c) => !grouped.has(c));
  if (other.length) {
    sections.Other = other.map((c) => c.subject);
    lines.push('### Other', '');
    for (const c of other) lines.push(`- ${c.subject}`);
    lines.push('');
  }
  return {
    markdown: lines.join('\n').trimEnd(),
    sections,
    breakingChanges: breaking.map((c) => ({ subject: c.subject, note: c.breakingNote })),
    commitCount: parsed.length,
  };
}

export async function runAgent(input = {}) {
  const commits = input.commits || [];
  const semver = computeNextSemver(input.currentVersion || '0.0.0', commits);
  const result = {
    status: 'completed',
    ...semver,
    changelog: draftChangelog(commits, { version: semver.nextVersion, date: input.date || null }),
  };
  if (input.fix) result.fix = autofixRefusalOnly('release-management-agent');
  return result;
}
