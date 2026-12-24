import fs from 'node:fs';
import path from 'node:path';
import { parseGeneratedRepos } from './generated-repos-readme.js';

/**
 * Duplicate-app guard (added 2026-12-22 after VYNTHERYX created three
 * SOLO variants: solo-sdk, solo-self-supervised-on-policy-rl and
 * solo-self-supervised-onpolicy-rl).
 *
 * Before a new app folder or app-repo is created, the candidate slug /
 * title is compared against everything that already exists:
 *   1. applications/ folders in this monorepo,
 *   2. the README "Repositories Created by VYNTHERYX" table,
 *   3. the owner's GitHub repositories, archived ones included
 *      (checked in app-repo-publisher.ts before repo creation).
 *
 * A close match means SKIP creation and log `duplicate-skipped` with
 * the matched repo — never create a `-2` copy. Thresholds are
 * deliberately conservative so genuinely new apps are not blocked:
 * exact/joined-name equality, or strong token overlap only.
 */

export interface ExistingAppRef {
  slug: string;
  name?: string;
  description?: string;
  /** Where this entry was found, e.g. "applications/", "README table", "GitHub repo (archived)". */
  source: string;
}

export interface DuplicateMatch {
  matched: ExistingAppRef;
  reason: string;
  score: number;
}

export class DuplicateAppError extends Error {
  readonly match: DuplicateMatch;
  constructor(candidateSlug: string, match: DuplicateMatch) {
    super(
      `duplicate-skipped: "${candidateSlug}" matches existing "${match.matched.slug}" ` +
        `(${match.matched.source}; ${match.reason}); not creating app/repo`,
    );
    this.name = 'DuplicateAppError';
    this.match = match;
  }
}

/** Generic words that carry no identity; ignored for token overlap. */
const GENERIC_TOKENS = new Set([
  'ai', 'app', 'apps', 'tool', 'tools', 'platform', 'sdk', 'api',
  'manager', 'system', 'the', 'a', 'an', 'for', 'and', 'with',
]);

export function dedupeTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

/** Name with all separators removed: "on-policy" and "onpolicy" collide. */
export function joinedName(raw: string): string {
  return dedupeTokens(raw).join('');
}

function identityTokens(raw: string): Set<string> {
  return new Set(dedupeTokens(raw).filter((t) => !GENERIC_TOKENS.has(t)));
}

/** Strip a trailing numeric suffix token ("solo-sdk-2" -> "solo-sdk"). */
function stripNumericSuffix(slug: string): string {
  return slug.replace(/-\d+$/, '');
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n;
}

/**
 * Return the closest existing entry if `candidate` is a duplicate of
 * it, else null. Candidate title/name are compared too, so a renamed
 * rebuild of the same idea is still caught.
 */
export function findDuplicateApp(
  candidate: { slug: string; name?: string; title?: string },
  existing: ExistingAppRef[],
): DuplicateMatch | null {
  const candSlug = candidate.slug.toLowerCase();
  const candJoined = joinedName(stripNumericSuffix(candSlug));
  const candTokens = identityTokens(candSlug);
  const candTitleTokens = identityTokens(
    [candidate.name, candidate.title].filter(Boolean).join(' '),
  );

  let best: DuplicateMatch | null = null;
  const consider = (m: DuplicateMatch) => {
    if (!best || m.score > best.score) best = m;
  };

  for (const ref of existing) {
    const refSlug = ref.slug.toLowerCase();
    if (candSlug === refSlug) {
      return { matched: ref, reason: 'exact slug already exists', score: 1 };
    }
    if (candJoined && candJoined === joinedName(stripNumericSuffix(refSlug))) {
      consider({
        matched: ref,
        reason: 'same name ignoring hyphens/punctuation/numeric suffix',
        score: 0.98,
      });
      continue;
    }
    const refTokens = identityTokens(refSlug);
    if (candTokens.size > 0 && refTokens.size > 0) {
      const shared = overlap(candTokens, refTokens);
      const jaccard = shared / (candTokens.size + refTokens.size - shared);
      const containment = shared / Math.min(candTokens.size, refTokens.size);
      if (shared >= 3 && containment >= 0.75) {
        consider({
          matched: ref,
          reason: `token overlap ${shared}/${Math.min(candTokens.size, refTokens.size)} identity tokens shared`,
          score: containment,
        });
        continue;
      }
      if (shared >= 2 && jaccard >= 0.6) {
        consider({
          matched: ref,
          reason: `token similarity ${jaccard.toFixed(2)}`,
          score: jaccard,
        });
        continue;
      }
    }
    // Title vs existing slug/name: catches a rebuild under a new slug.
    if (candTitleTokens.size >= 3) {
      const refTitleTokens = identityTokens(`${refSlug} ${ref.name ?? ''}`);
      if (refTitleTokens.size >= 3) {
        const shared = overlap(candTitleTokens, refTitleTokens);
        const jaccard =
          shared / (candTitleTokens.size + refTitleTokens.size - shared);
        if (shared >= 3 && jaccard >= 0.7) {
          consider({
            matched: ref,
            reason: `title similarity ${jaccard.toFixed(2)}`,
            score: jaccard,
          });
        }
      }
    }
  }
  return best;
}

/** Existing apps from applications/ folders + the README generated table. */
export function collectLocalExistingApps(
  applicationsDir: string,
  readmePath?: string,
): ExistingAppRef[] {
  const out: ExistingAppRef[] = [];
  const seen = new Set<string>();
  const add = (ref: ExistingAppRef) => {
    const key = ref.slug.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(ref);
  };
  try {
    for (const entry of fs.readdirSync(applicationsDir, {
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) {
        add({ slug: entry.name, source: 'applications/ folder' });
      }
    }
  } catch {
    // No applications/ yet: nothing local to dedupe against.
  }
  if (readmePath) {
    try {
      for (const row of parseGeneratedRepos(fs.readFileSync(readmePath, 'utf8'))) {
        add({
          slug: row.slug,
          description: row.description,
          source: 'README generated-repos table',
        });
      }
    } catch {
      // README unreadable: folder check above still applies.
    }
  }
  return out;
}
