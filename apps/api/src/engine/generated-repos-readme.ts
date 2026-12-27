/**
 * Auto-maintained README table of repositories VYNTHERYX created.
 *
 * The daily CLI calls `upsertGeneratedRepoRow` only after an app repo
 * publish succeeds (published/updated), then commits README.md. Rows live
 * between the markers below so regeneration never touches the rest of
 * the README, and re-running for the same slug updates its row in place
 * instead of duplicating it.
 */

export const GENERATED_REPOS_START = '<!-- VYNTHERYX:GENERATED-REPOS:START -->';
export const GENERATED_REPOS_END = '<!-- VYNTHERYX:GENERATED-REPOS:END -->';

export interface GeneratedRepoEntry {
  slug: string;
  repoUrl: string;
  description: string;
  /** ISO date (YYYY-MM-DD) the repo was first created. */
  createdDate: string;
}

/**
 * Generated repos that were archived as old versions during the
 * 2026-12-21 consolidation, mapped to their current replacement slug.
 * Rendered rows for these slugs always carry the archived label, so a
 * daily regeneration cannot silently present them as active again.
 */
export const ARCHIVED_GENERATED_REPOS: Record<string, string> = {
  'accelerating-video-world-models-edge-darc': 'darc-edge-video-accelerator',
  'solo-self-supervised-on-policy-rl': 'solo-sdk',
};

/**
 * Duplicate generated repos awaiting owner archiving, mapped to the
 * current replacement. Created before the dedupe rule (app-dedupe.ts);
 * labelled on every regeneration so they never look current.
 */
export const DUPLICATE_GENERATED_REPOS: Record<string, string> = {
  'solo-self-supervised-onpolicy-rl': 'solo-sdk',
};

const ARCHIVED_SUFFIX_RE =
  /\s*⚠️ \*\*(?:Archived old version|Duplicate old version)\*\* → \[[^\]]+\]\([^)]+\)\s*$/;

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function descriptionCell(entry: GeneratedRepoEntry): string {
  const base = escapeCell(entry.description.replace(ARCHIVED_SUFFIX_RE, ''));
  const archivedReplacement = ARCHIVED_GENERATED_REPOS[entry.slug];
  const duplicateReplacement = DUPLICATE_GENERATED_REPOS[entry.slug];
  const replacement = archivedReplacement ?? duplicateReplacement;
  if (!replacement) return base;
  const label = archivedReplacement
    ? 'Archived old version'
    : 'Duplicate old version';
  const replacementUrl = entry.repoUrl.replace(/\/[^/]+$/, `/${replacement}`);
  return `${base} ⚠️ **${label}** → [${replacement}](${replacementUrl})`;
}

export function renderGeneratedReposTable(entries: GeneratedRepoEntry[]): string {
  // One row per slug, always: duplicate rows can never render.
  const bySlug = new Map<string, GeneratedRepoEntry>();
  for (const e of entries) if (!bySlug.has(e.slug)) bySlug.set(e.slug, e);
  const rows = [...bySlug.values()]
    .sort((a, b) => a.createdDate.localeCompare(b.createdDate) || a.slug.localeCompare(b.slug))
    .map(
      (e) =>
        `| [${escapeCell(e.slug)}](${e.repoUrl}) | ${descriptionCell(e)} | ${e.createdDate} |`,
    );
  return [
    GENERATED_REPOS_START,
    '| Repository | What it does | Created |',
    '| --- | --- | --- |',
    ...rows,
    GENERATED_REPOS_END,
  ].join('\n');
}

/** Parse existing rows between the markers (empty if section absent). */
export function parseGeneratedRepos(readme: string): GeneratedRepoEntry[] {
  const start = readme.indexOf(GENERATED_REPOS_START);
  const end = readme.indexOf(GENERATED_REPOS_END);
  if (start === -1 || end === -1 || end < start) return [];
  const block = readme.slice(start, end);
  const entries: GeneratedRepoEntry[] = [];
  for (const line of block.split('\n')) {
    const m = line.match(/^\|\s*\[([^\]]+)\]\((https:\/\/github\.com\/[^)\s]+)\)\s*\|\s*(.*?)\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|$/);
    if (m) {
      entries.push({
        slug: m[1].trim(),
        repoUrl: m[2].trim(),
        description: m[3].replace(/\\\|/g, '|').replace(ARCHIVED_SUFFIX_RE, '').trim(),
        createdDate: m[4],
      });
    }
  }
  return entries;
}

/**
 * Insert or update one entry and return the new README. If the markers
 * are missing, the whole section is appended. The original createdDate
 * is preserved when a slug is re-published.
 */
export function upsertGeneratedRepoRow(readme: string, entry: GeneratedRepoEntry): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug)) {
    throw new Error(`Invalid generated repo slug: ${entry.slug}`);
  }
  if (!entry.repoUrl.startsWith('https://github.com/')) {
    throw new Error(`Invalid generated repo URL: ${entry.repoUrl}`);
  }
  const existing = parseGeneratedRepos(readme);
  const prior = existing.find((e) => e.slug === entry.slug);
  const merged = existing.filter((e) => e.slug !== entry.slug);
  merged.push(prior ? { ...entry, createdDate: prior.createdDate } : entry);
  const table = renderGeneratedReposTable(merged);

  const start = readme.indexOf(GENERATED_REPOS_START);
  const end = readme.indexOf(GENERATED_REPOS_END);
  if (start !== -1 && end !== -1 && end > start) {
    return readme.slice(0, start) + table + readme.slice(end + GENERATED_REPOS_END.length);
  }
  const section = [
    '',
    '## Repositories Created by VYNTHERYX',
    '',
    'Every repository below was built, tested and published autonomously by VYNTHERYX. This table updates itself on each successful daily publish.',
    '',
    table,
    '',
  ].join('\n');
  return readme.replace(/\s*$/, '\n') + section;
}
