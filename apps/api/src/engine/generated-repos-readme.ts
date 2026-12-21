/**
 * Auto-maintained README table of repositories VYNTRIX created.
 *
 * The daily CLI calls `upsertGeneratedRepoRow` only after an app repo
 * publish succeeds (published/updated), then commits README.md. Rows live
 * between the markers below so regeneration never touches the rest of
 * the README, and re-running for the same slug updates its row in place
 * instead of duplicating it.
 */

export const GENERATED_REPOS_START = '<!-- VYNTRIX:GENERATED-REPOS:START -->';
export const GENERATED_REPOS_END = '<!-- VYNTRIX:GENERATED-REPOS:END -->';

export interface GeneratedRepoEntry {
  slug: string;
  repoUrl: string;
  description: string;
  /** ISO date (YYYY-MM-DD) the repo was first created. */
  createdDate: string;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function renderGeneratedReposTable(entries: GeneratedRepoEntry[]): string {
  const rows = [...entries]
    .sort((a, b) => a.createdDate.localeCompare(b.createdDate) || a.slug.localeCompare(b.slug))
    .map(
      (e) =>
        `| [${escapeCell(e.slug)}](${e.repoUrl}) | ${escapeCell(e.description)} | ${e.createdDate} |`,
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
        description: m[3].replace(/\\\|/g, '|').trim(),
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
    '## Repositories Created by VYNTRIX',
    '',
    'Every repository below was built, tested and published autonomously by VYNTRIX. This table updates itself on each successful daily publish.',
    '',
    table,
    '',
  ].join('\n');
  return readme.replace(/\s*$/, '\n') + section;
}
