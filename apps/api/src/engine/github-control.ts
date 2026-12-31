import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppConfig } from '../config.js';
import { buildChildEnv } from '../security/child-env.js';
import type { VyntheryxStore } from '../db/repositories.js';
import {
  assertBranchName,
  assertGithubFullName,
  assertRelativePath,
  redactSecrets,
} from '../security/validation.js';

const execFileAsync = promisify(execFile);

export interface GitCommitSummary {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface GithubControlStatus {
  configuredOwner: string;
  configuredRepo: string;
  hasGithubToken: boolean;
  localGitInitialized: boolean;
  currentBranch: string | null;
  localCommits: GitCommitSummary[];
  remoteConnected: boolean;
  remoteMessage: string;
  remoteStats?: {
    stars: number;
    forks: number;
    watchers: number;
    openIssues: number;
    htmlUrl: string;
    defaultBranch: string;
  };
  structureReady: {
    applicationsDir: boolean;
    reportsDir: boolean;
    documentationDir: boolean;
    bugReportsDir: boolean;
    issueTemplatesDir: boolean;
  };
}

export class GitHubControlEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly config: AppConfig,
  ) {}

  ensureCentralRepoStructure(): void {
    fs.mkdirSync(this.config.applicationsDir, { recursive: true });
    fs.mkdirSync(this.config.reportsDir, { recursive: true });
    fs.mkdirSync(this.config.documentationDir, { recursive: true });
    fs.mkdirSync(this.config.bugReportsDir, { recursive: true });
    const issueTmplDir = path.join(
      this.config.rootDir,
      '.github',
      'ISSUE_TEMPLATE',
    );
    fs.mkdirSync(issueTmplDir, { recursive: true });

    const bugTemplate = path.join(issueTmplDir, 'bug_report.md');
    if (!fs.existsSync(bugTemplate)) {
      fs.writeFileSync(
        bugTemplate,
        `---
name: Bug Report
about: Report a verified defect in a VYNTHERYX application
title: "[BUG] "
labels: bug
---

## Affected Application
(Name / slug under \`applications/\`)

## Observed Behavior & Logs
Paste observed error output or failing test trace.

## Expected Behavior
Describe expected behavior.
`,
        'utf8',
      );
    }

    const contribPath = path.join(this.config.rootDir, 'CONTRIBUTING.md');
    if (!fs.existsSync(contribPath)) {
      fs.writeFileSync(
        contribPath,
        `# Contributing to VYNTHERYX

All autonomously generated products live under \`applications/<slug>/\`.

## Verification Standards
- Every pull request must pass \`npm run build\`, \`npm run typecheck\`, and \`npm test\`.
- Bug fixes must include a regression test and verified execution logs.
- Never commit API keys, secrets, or \`.env\` files.
`,
        'utf8',
      );
    }
  }

  private async runGit(args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: this.config.rootDir,
        timeout: 15000,
        env: buildChildEnv(),
      });
      return stdout.trim();
    } catch (err) {
      throw new Error(
        redactSecrets(err instanceof Error ? err.message : String(err), [
          this.config.githubToken,
        ]),
      );
    }
  }

  async initializeLocalGit(): Promise<{ initialized: boolean; branch: string }> {
    this.ensureCentralRepoStructure();
    const gitDir = path.join(this.config.rootDir, '.git');
    if (!fs.existsSync(gitDir)) {
      await this.runGit(['init', '-b', 'main']);
    }
    const branch = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD']).catch(
      () => 'main',
    );
    return { initialized: true, branch };
  }

  async getStatus(workspaceId: string): Promise<GithubControlStatus> {
    this.ensureCentralRepoStructure();
    const settings = this.store.getWorkspaceSettings(workspaceId);
    assertGithubFullName(`${settings.githubOwner}/${settings.githubRepo}`);
    const token = this.store.getGithubToken(workspaceId, this.config.githubToken);
    const gitDir = path.join(this.config.rootDir, '.git');
    const localGitInitialized = fs.existsSync(gitDir);

    let currentBranch: string | null = null;
    const localCommits: GitCommitSummary[] = [];

    if (localGitInitialized) {
      currentBranch = await this.runGit([
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]).catch(() => null);
      const rawLog = await this.runGit([
        'log',
        '-n',
        '15',
        '--pretty=format:%H%x1f%s%x1f%an%x1f%aI',
      ]).catch(() => '');
      if (rawLog) {
        for (const line of rawLog.split('\n')) {
          const [sha, message, author, date] = line.split('\x1f');
          if (sha) {
            localCommits.push({
              sha: sha.slice(0, 8),
              message: message || '',
              author: author || '',
              date: date || '',
            });
          }
        }
      }
    }

    let remoteConnected = false;
    let remoteMessage = token
      ? 'Configured'
      : 'GITHUB_TOKEN not configured (set in Intelligence Settings or .env to sync with GitHub).';
    let remoteStats: GithubControlStatus['remoteStats'];

    if (token) {
      try {
        const res = await fetch(
          `https://api.github.com/repos/${settings.githubOwner}/${settings.githubRepo}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'User-Agent': 'VYNTHERYX-Control/1.0',
            },
          },
        );
        if (res.ok) {
          const repoJson = (await res.json()) as {
            stargazers_count?: number;
            forks_count?: number;
            subscribers_count?: number;
            open_issues_count?: number;
            html_url?: string;
            default_branch?: string;
          };
          remoteConnected = true;
          remoteMessage = `Connected to ${settings.githubOwner}/${settings.githubRepo}`;
          remoteStats = {
            stars: repoJson.stargazers_count ?? 0,
            forks: repoJson.forks_count ?? 0,
            watchers: repoJson.subscribers_count ?? 0,
            openIssues: repoJson.open_issues_count ?? 0,
            htmlUrl:
              repoJson.html_url ||
              `https://github.com/${settings.githubOwner}/${settings.githubRepo}`,
            defaultBranch: repoJson.default_branch || 'main',
          };
        } else {
          remoteMessage = `GitHub API returned HTTP ${res.status} for ${settings.githubOwner}/${settings.githubRepo}`;
        }
      } catch (err) {
        remoteMessage = redactSecrets(
          err instanceof Error ? err.message : String(err),
          [token],
        );
      }
    }

    return {
      configuredOwner: settings.githubOwner,
      configuredRepo: settings.githubRepo,
      hasGithubToken: Boolean(token),
      localGitInitialized,
      currentBranch,
      localCommits,
      remoteConnected,
      remoteMessage,
      remoteStats,
      structureReady: {
        applicationsDir: fs.existsSync(this.config.applicationsDir),
        reportsDir: fs.existsSync(this.config.reportsDir),
        documentationDir: fs.existsSync(this.config.documentationDir),
        bugReportsDir: fs.existsSync(this.config.bugReportsDir),
        issueTemplatesDir: fs.existsSync(
          path.join(this.config.rootDir, '.github', 'ISSUE_TEMPLATE'),
        ),
      },
    };
  }

  async commitVerifiedApplication(
    workspaceId: string,
    appId: string,
    pushRemote = false,
  ): Promise<{
    committed: boolean;
    pushed: boolean;
    commitSha: string | null;
    message: string;
  }> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');
    if (app.buildStatus !== 'passed' || app.testStatus !== 'passed') {
      throw new Error(
        'Refusing to commit unverified application. Both build and tests must pass first.',
      );
    }

    await this.initializeLocalGit();
    const relPath = assertRelativePath(
      path.relative(this.config.rootDir, app.rootPath),
    );
    await this.runGit(['add', '--', relPath]);

    const statusOut = await this.runGit(['status', '--porcelain', '--', relPath]);
    let commitSha = app.latestCommitSha;
    let committed = false;

    if (statusOut) {
      // Ensure local git user identity exists for automated commits if not configured globally
      const userName = await this.runGit(['config', 'user.name']).catch(
        () => '',
      );
      if (!userName) {
        await this.runGit(['config', 'user.name', 'VYNTHERYX AI']);
        await this.runGit(['config', 'user.email', 'vyntheryx@local.ai']);
      }
      await this.runGit([
        'commit',
        '-m',
        `feat(apps): publish ${app.slug} (Created by VYNTHERYX AI)`,
      ]);
      commitSha = (await this.runGit(['rev-parse', '--short', 'HEAD'])).trim();
      committed = true;
      this.store.updateApplication(appId, { latestCommitSha: commitSha });
    }

    let pushed = false;
    let message = committed
      ? `Committed ${app.slug} locally (${commitSha}).`
      : 'No uncommitted changes in application directory.';

    if (pushRemote) {
      const settings = this.store.getWorkspaceSettings(workspaceId);
      assertGithubFullName(`${settings.githubOwner}/${settings.githubRepo}`);
      const token = this.store.getGithubToken(
        workspaceId,
        this.config.githubToken,
      );
      const remotes = await this.runGit(['remote']).catch(() => '');
      if (!token) {
        message += ' Remote push skipped: GITHUB_TOKEN not configured.';
      } else if (!remotes.includes('origin')) {
        message += ` Remote push skipped: no git 'origin' remote configured for ${settings.githubOwner}/${settings.githubRepo}.`;
      } else {
        const branch = assertBranchName(
          (await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD']).catch(
            () => 'main',
          )) || 'main',
        );
        await this.runGit(['push', 'origin', branch]);
        pushed = true;
        message += ` Pushed to origin/${branch}.`;
      }
    }

    this.store.appendExecutionEvent({
      workspaceId,
      sourceType: 'github',
      sourceId: appId,
      eventType: committed ? 'github.app.committed' : 'github.app.checked',
      payload: { slug: app.slug, commitSha, pushed },
    });

    return { committed, pushed, commitSha, message };
  }
}
