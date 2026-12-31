import {
  assertGithubOwner,
  assertGithubRepo,
  assertRelativePath,
  redactSecrets,
  ValidationError,
} from '../security/validation.js';
import { parseBooleanEnv, parseBooleanEnvDefaultOn, type AppRepoConfig } from '../config.js';

export type { AppRepoConfig };
import {
  checkPatchGuardrails,
  formatGuardrailViolations,
} from './patch-guardrails.js';
import { findDuplicateApp, type ExistingAppRef } from './app-dedupe.js';
import {
  checkPublishQualityGate,
  formatQualityGateFailures,
} from './publish-quality-gate.js';

/**
 * Opt-in: publish each verified generated application as its own public
 * GitHub repository (owner/<slug>) in addition to applications/<slug> in
 * the VYNTHERYX monorepo.
 *
 * Auth reality: the GitHub Actions GITHUB_TOKEN is scoped to the current
 * repository and cannot create user repositories. This therefore requires
 * BOTH VYNTHERYX_CREATE_APP_REPOS=1 and VYNTHERYX_GITHUB_PAT (a PAT the user
 * creates and stores as a secret; see docs/CREATE_APP_REPOS.md). When
 * either is missing, or the API fails, publishing is skipped with a clear
 * reason and the daily run continues with the app in applications/ only.
 */

export const VYNTHERYX_APP_REPO_MARKER = 'Built autonomously by VYNTHERYX';
export const VYNTHERYX_APP_REPO_TOPIC = 'vyntheryx-generated';

export function appRepoConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): AppRepoConfig {
  return {
    enabled: parseBooleanEnv(env.VYNTHERYX_CREATE_APP_REPOS ?? env.VYNTRIX_CREATE_APP_REPOS),
    pat: env.VYNTHERYX_GITHUB_PAT || env.VYNTRIX_GITHUB_PAT || '',
    owner: (env.VYNTHERYX_GITHUB_OWNER || env.VYNTRIX_GITHUB_OWNER || '').trim(),
    requireApproval: parseBooleanEnvDefaultOn(env.VYNTHERYX_PUBLISH_REQUIRE_APPROVAL),
    approvedSlugs: (env.VYNTHERYX_PUBLISH_APPROVED_SLUGS || '')
      .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  };
}

export interface AppRepoFile {
  /** Path relative to the app root, e.g. "src/app.py". */
  path: string;
  content: string;
}

export interface PublishAppRepoInput {
  owner: string;
  slug: string;
  name?: string;
  description?: string;
  homepage?: string;
  topics?: string[];
  files: AppRepoFile[];
  /** Best-language-per-app: language the generator chose for this app. */
  language?: string;
  /** Every file in the app folder; gate fails if publish set omits any. */
  expectedFiles?: string[];
  buildStatus?: string;
  testStatus?: string;
}

export type PublishAppRepoResult =
  | { status: 'published' | 'updated'; repoUrl: string; reason: string }
  | { status: 'skipped'; repoUrl?: string; reason: string };

type FetchFn = typeof fetch;

export interface AppRepoPublisherDeps {
  fetchFn?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  apiBaseUrl?: string;
  maxRetries?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function skipped(reason: string): PublishAppRepoResult {
  return { status: 'skipped', reason: `repo creation skipped: ${reason}` };
}

export class AppRepoPublisher {
  private readonly fetchFn: FetchFn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly apiBaseUrl: string;
  private readonly maxRetries: number;

  constructor(
    private readonly config: AppRepoConfig,
    deps: AppRepoPublisherDeps = {},
  ) {
    this.fetchFn = deps.fetchFn ?? fetch;
    this.sleep = deps.sleep ?? defaultSleep;
    this.apiBaseUrl = (deps.apiBaseUrl ?? 'https://api.github.com').replace(
      /\/$/,
      '',
    );
    this.maxRetries = deps.maxRetries ?? 3;
  }

  /**
   * Publish (or update) the app's own repo. Never throws: every failure
   * becomes a skipped result so the daily run is never failed by this.
   */
  async publish(input: PublishAppRepoInput): Promise<PublishAppRepoResult> {
    try {
      return await this.publishInner(input);
    } catch (err) {
      const msg = redactSecrets(
        err instanceof Error ? err.message : String(err),
        [this.config.pat],
      );
      return skipped(msg);
    }
  }

  private async publishInner(
    input: PublishAppRepoInput,
  ): Promise<PublishAppRepoResult> {
    if (!this.config.enabled) {
      return skipped(
        'VYNTHERYX_CREATE_APP_REPOS is not set to 1 (opt-in, see docs/CREATE_APP_REPOS.md)',
      );
    }
    if (!this.config.pat) {
      return skipped(
        'VYNTHERYX_GITHUB_PAT is not set; the Actions GITHUB_TOKEN cannot create user repositories (see docs/CREATE_APP_REPOS.md)',
      );
    }

    let owner: string;
    let slug: string;
    try {
      owner = assertGithubOwner(input.owner);
      slug = assertGithubRepo(input.slug);
      // Generated slugs are kebab-case; reject anything that is not a
      // clean slug even if GitHub would accept it as a repo name.
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) {
        throw new ValidationError(`Invalid app slug: ${JSON.stringify(slug)}`);
      }
      for (const f of input.files) assertRelativePath(f.path);
    } catch (err) {
      return skipped(
        err instanceof Error ? err.message : 'invalid owner/slug/path',
      );
    }
    if (input.files.length === 0) return skipped('app has no files to publish');
    // Human approval gate (default ON, including when the config omits
    // the flag): only operator-approved slugs may leave the monorepo —
    // checked before any GitHub API call, so an unapproved app makes
    // zero requests. Explicit requireApproval=false opts out.
    if (this.config.requireApproval !== false &&
        !(this.config.approvedSlugs ?? []).includes(slug.toLowerCase())) {
      return skipped(
        `operator approval required: "${slug}" is not in VYNTHERYX_PUBLISH_APPROVED_SLUGS (approval is default-on; set VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=0 to opt out)`,
      );
    }

    // Guardrails run before anything leaves the monorepo. Paths are
    // presented as applications/<slug>/... so the executed-test rules
    // match the monorepo layout the guardrails were written for.
    const guardrails = checkPatchGuardrails(
      input.files.map((f) => ({
        relativePath: `applications/${slug}/${f.path}`,
        content: f.content,
      })),
    );
    if (!guardrails.ok) {
      return skipped(
        `patch guardrails rejected the app: ${formatGuardrailViolations(guardrails)}`,
      );
    }

    // Quality gate: a separate public repo is earned, not automatic.
    // Fail = app stays in applications/ + daily report names the failed
    // checks; no repo, no generated-repos README row.
    const gate = checkPublishQualityGate({
      slug,
      language: input.language,
      files: input.files,
      expectedFiles: input.expectedFiles,
      buildStatus: input.buildStatus,
      testStatus: input.testStatus,
    });
    if (!gate.ok) {
      return skipped(formatQualityGateFailures(gate));
    }

    const description = (
      input.description?.trim()
        ? `${input.description.trim()} — ${VYNTHERYX_APP_REPO_MARKER}`
        : VYNTHERYX_APP_REPO_MARKER
    ).slice(0, 350);
    const topics = [
      ...new Set([
        VYNTHERYX_APP_REPO_TOPIC,
        ...(input.topics ?? [])
          .map((t) => t.toLowerCase().replace(/[^a-z0-9-]/g, '-'))
          .filter((t) => /^[a-z0-9][a-z0-9-]{0,49}$/.test(t)),
      ]),
    ].slice(0, 20);

    // Dedupe rule: compare against ALL of the owner's repos, archived
    // included, before creating anything. A close-but-not-exact match
    // (e.g. solo-self-supervised-onpolicy-rl vs the archived
    // solo-self-supervised-on-policy-rl) skips creation; the exact
    // slug is handled below as the update/leave-untouched path.
    // Fail closed: if the repo list cannot be read, do not create.
    const ownerRepos: ExistingAppRef[] = [];
    for (let page = 1; page <= 5; page++) {
      const list = await this.api(
        'GET',
        `/user/repos?per_page=100&affiliation=owner&page=${page}`,
      );
      if (list.status >= 400 || !Array.isArray(list.body)) {
        return skipped(
          `duplicate check failed: listing owner repos returned HTTP ${list.status}; not creating ${owner}/${slug}`,
        );
      }
      for (const r of list.body as Array<{
        name?: string;
        description?: string | null;
        archived?: boolean;
        owner?: { login?: string };
      }>) {
        if (!r.name) continue;
        if (r.owner?.login && r.owner.login.toLowerCase() !== owner.toLowerCase()) {
          continue;
        }
        ownerRepos.push({
          slug: r.name,
          description: r.description ?? undefined,
          source: r.archived ? 'GitHub repo (archived)' : 'GitHub repo',
        });
      }
      if ((list.body as unknown[]).length < 100) break;
    }
    const duplicate = findDuplicateApp(
      { slug, name: input.name },
      ownerRepos.filter((r) => r.slug.toLowerCase() !== slug.toLowerCase()),
    );
    if (duplicate) {
      return {
        status: 'skipped',
        repoUrl: `https://github.com/${owner}/${duplicate.matched.slug}`,
        reason:
          `duplicate-skipped: "${slug}" matches existing "${duplicate.matched.slug}" ` +
          `(${duplicate.matched.source}; ${duplicate.reason}); not creating repo`,
      };
    }

    // Dedupe: does owner/<slug> already exist?
    const existing = await this.api(
      'GET',
      `/repos/${owner}/${slug}`,
      undefined,
      [404],
    );
    let created = false;
    let repoUrl = `https://github.com/${owner}/${slug}`;
    if (existing.status === 404) {
      const res = await this.api('POST', '/user/repos', {
        name: slug,
        description,
        homepage: input.homepage || undefined,
        private: false,
        auto_init: false,
        has_issues: true,
      });
      if (res.status >= 400) {
        return skipped(
          `GitHub repo creation failed (HTTP ${res.status}): ${this.errorText(res.body)}`,
        );
      }
      created = true;
      repoUrl =
        (res.body as { html_url?: string })?.html_url || repoUrl;
    } else if (existing.status >= 400) {
      return skipped(
        `checking existing repo failed (HTTP ${existing.status}): ${this.errorText(existing.body)}`,
      );
    } else {
      const repo = existing.body as {
        html_url?: string;
        description?: string | null;
        topics?: string[];
      };
      repoUrl = repo.html_url || repoUrl;
      const ours =
        (repo.description ?? '').includes(VYNTHERYX_APP_REPO_MARKER) ||
        // Legacy pre-rename marker/topic (VYNTRIX -> VYNTHERYX, 2026-12-24)
        (repo.description ?? '').includes('Built autonomously by VYNTRIX') ||
        (repo.topics ?? []).includes(VYNTHERYX_APP_REPO_TOPIC) ||
        (repo.topics ?? []).includes('vyntrix-generated');
      if (!ours) {
        return {
          status: 'skipped',
          repoUrl,
          reason: `repo creation skipped: ${owner}/${slug} already exists and was not created by VYNTHERYX; leaving it untouched`,
        };
      }
      // Ours: refresh description/homepage, then update files below.
      await this.api('PATCH', `/repos/${owner}/${slug}`, {
        description,
        homepage: input.homepage || undefined,
      });
    }

    // Topics (best-effort: a topics failure must not lose the publish).
    await this.api('PUT', `/repos/${owner}/${slug}/topics`, { names: topics });

    // Push files sequentially via the Contents API. On a brand-new empty
    // repo the first PUT creates the initial commit; on our existing repo
    // unchanged files are skipped and changed files are updated by SHA.
    let written = 0;
    for (const file of input.files) {
      const encodedPath = file.path
        .split('/')
        .map(encodeURIComponent)
        .join('/');
      let sha: string | undefined;
      if (!created) {
        const cur = await this.api(
          'GET',
          `/repos/${owner}/${slug}/contents/${encodedPath}`,
          undefined,
          [404],
        );
        if (cur.status === 200) {
          const body = cur.body as { sha?: string; content?: string };
          sha = body.sha;
          const existingContent = body.content
            ? Buffer.from(body.content.replace(/\n/g, ''), 'base64').toString(
                'utf8',
              )
            : null;
          if (existingContent === file.content) continue;
        }
      }
      const res = await this.api(
        'PUT',
        `/repos/${owner}/${slug}/contents/${encodedPath}`,
        {
          message: created
            ? `feat: add autonomously built ${slug} (VYNTHERYX)`
            : `chore: sync ${slug} from VYNTHERYX applications/${slug}`,
          content: Buffer.from(file.content, 'utf8').toString('base64'),
          ...(sha ? { sha } : {}),
        },
      );
      if (res.status >= 400) {
        return {
          status: 'skipped',
          repoUrl,
          reason: `repo creation skipped: pushing ${file.path} failed (HTTP ${res.status}): ${this.errorText(res.body)}`,
        };
      }
      written++;
    }

    return created
      ? {
          status: 'published',
          repoUrl,
          reason: `created ${owner}/${slug} and pushed ${written} file(s)`,
        }
      : {
          status: 'updated',
          repoUrl,
          reason: `updated existing VYNTHERYX repo ${owner}/${slug} (${written} file(s) written)`,
        };
  }

  private errorText(body: unknown): string {
    const msg =
      body && typeof body === 'object' && 'message' in body
        ? String((body as { message: unknown }).message)
        : 'unknown error';
    return redactSecrets(msg, [this.config.pat]).slice(0, 300);
  }

  /** GitHub API call with rate-limit backoff. Never logs the PAT. */
  private async api(
    method: string,
    pathSuffix: string,
    body?: unknown,
    okStatuses: number[] = [],
  ): Promise<{ status: number; body: unknown }> {
    let attempt = 0;
    for (;;) {
      const res = await this.fetchFn(`${this.apiBaseUrl}${pathSuffix}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.pat}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'VYNTHERYX',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text().catch(() => '');
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { message: text.slice(0, 300) };
      }
      const rateLimited =
        res.status === 429 ||
        (res.status === 403 &&
          (res.headers.get('x-ratelimit-remaining') === '0' ||
            /rate limit/i.test(text)));
      if (
        rateLimited &&
        !okStatuses.includes(res.status) &&
        attempt < this.maxRetries
      ) {
        attempt++;
        const retryAfter = Number(res.headers.get('retry-after'));
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        let waitMs = 1000 * 2 ** attempt;
        if (Number.isFinite(retryAfter) && retryAfter > 0) {
          waitMs = retryAfter * 1000;
        } else if (Number.isFinite(reset) && reset > 0) {
          waitMs = Math.max(0, reset * 1000 - Date.now());
        }
        await this.sleep(Math.min(waitMs, 65_000));
        continue;
      }
      return { status: res.status, body: parsed };
    }
  }
}
