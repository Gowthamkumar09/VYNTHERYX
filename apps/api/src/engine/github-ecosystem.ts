import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  BotRepositoryDTO,
  CreateGithubIssueInput,
  GithubIssueRecordDTO,
  IssueCategory,
} from '@vyntrix/shared';
import type { AppConfig } from '../config.js';
import type { VyntrixStore } from '../db/repositories.js';

const execFileAsync = promisify(execFile);

const ISSUE_LABELS: Array<{ name: string; color: string; description: string }> = [
  { name: 'bug', color: 'd73a4a', description: 'Something is broken or failing tests' },
  { name: 'enhancement', color: 'a2eeef', description: 'Improvement to existing functionality' },
  { name: 'security', color: 'b60205', description: 'Security hardening or vulnerability fix' },
  { name: 'performance', color: 'fbca04', description: 'Latency, memory, or throughput optimization' },
  { name: 'documentation', color: '0075ca', description: 'Documentation, README, or API guide updates' },
  { name: 'testing', color: '1d76db', description: 'Unit, integration, or regression test coverage' },
  { name: 'feature', color: '0e8a16', description: 'New platform capability or module' },
  { name: 'maintenance', color: 'cfd3d7', description: 'Dependency, build, or reliability upkeep' },
  { name: 'agent-improvement', color: '5319e7', description: 'Upgrade to a VYNTRIX specialized agent' },
  { name: 'automation', color: '006b75', description: 'Scheduler, CI/CD, or GitHub workflow automation' },
];

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{30,}/,
  /sk-[A-Za-z0-9]{20,}/,
  /sk-ant-[A-Za-z0-9\-_]{20,}/,
  /ghp_[A-Za-z0-9]{25,}/,
  /github_pat_[A-Za-z0-9_]{25,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

function jaccardSimilarity(a: string, b: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2),
    );
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export interface GithubEcosystemOverview {
  connected: boolean;
  message: string;
  mainRepo: {
    fullName: string;
    htmlUrl: string;
    defaultBranch: string;
    latestCommitSha: string | null;
    latestCommitMessage: string | null;
    latestCommitUrl: string | null;
    openIssues: number;
    closedIssues: number;
    openPullRequests: number;
    latestWorkflow: {
      name: string;
      status: string;
      conclusion: string | null;
      htmlUrl: string;
      createdAt: string;
    } | null;
  };
  botRepositories: BotRepositoryDTO[];
  issues: GithubIssueRecordDTO[];
  recentCommits: Array<{
    repo: string;
    sha: string;
    message: string;
    author: string;
    date: string;
    url: string;
  }>;
  recentPullRequests: Array<{
    repo: string;
    number: number;
    title: string;
    state: string;
    url: string;
  }>;
}

export class GithubEcosystemEngine {
  constructor(
    private readonly store: VyntrixStore,
    private readonly config: AppConfig,
  ) {}

  private headers(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'VYNTRIX-Autonomous-Org/1.0',
    };
  }

  private getToken(workspaceId: string): string {
    return this.store.getGithubToken(workspaceId, this.config.githubToken);
  }

  getMainRepoFullName(workspaceId: string): string {
    const s = this.store.getWorkspaceSettings(workspaceId);
    return `${s.githubOwner}/${s.githubRepo}`;
  }

  async ensureRepoExists(params: {
    token: string;
    owner: string;
    name: string;
    description: string;
  }): Promise<{ htmlUrl: string; defaultBranch: string; created: boolean }> {
    const fullName = `${params.owner}/${params.name}`;
    const headers = this.headers(params.token);
    const existing = await fetch(`https://api.github.com/repos/${fullName}`, {
      headers,
    });
    if (existing.ok) {
      const json = (await existing.json()) as {
        html_url?: string;
        default_branch?: string;
      };
      return {
        htmlUrl: json.html_url || `https://github.com/${fullName}`,
        defaultBranch: json.default_branch || 'main',
        created: false,
      };
    }
    if (existing.status !== 404) {
      throw new Error(
        `Unable to inspect ${fullName}: HTTP ${existing.status}`,
      );
    }

    const createRes = await fetch('https://api.github.com/user/repos', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: params.name,
        description: params.description,
        private: false,
        has_issues: true,
        auto_init: false,
      }),
    });
    if (!createRes.ok) {
      const txt = await createRes.text().catch(() => '');
      throw new Error(
        `Failed to create repository ${fullName}: ${createRes.status} ${txt}`,
      );
    }
    const createdJson = (await createRes.json()) as {
      html_url?: string;
      default_branch?: string;
    };
    return {
      htmlUrl: createdJson.html_url || `https://github.com/${fullName}`,
      defaultBranch: createdJson.default_branch || 'main',
      created: true,
    };
  }

  async ensureLabels(repoFullName: string, token: string): Promise<void> {
    const headers = this.headers(token);
    const res = await fetch(
      `https://api.github.com/repos/${repoFullName}/labels?per_page=100`,
      { headers },
    );
    if (!res.ok) return;
    const existing = (await res.json()) as Array<{ name: string }>;
    const existingNames = new Set(existing.map((l) => l.name.toLowerCase()));
    for (const lbl of ISSUE_LABELS) {
      if (existingNames.has(lbl.name)) continue;
      await fetch(`https://api.github.com/repos/${repoFullName}/labels`, {
        method: 'POST',
        headers,
        body: JSON.stringify(lbl),
      }).catch(() => {});
    }
  }

  async listRemoteIssues(
    repoFullName: string,
    token: string,
    state: 'open' | 'closed' | 'all' = 'all',
  ): Promise<
    Array<{
      number: number;
      title: string;
      body: string;
      state: 'open' | 'closed';
      html_url: string;
      labels: Array<{ name: string }>;
      pull_request?: unknown;
    }>
  > {
    const res = await fetch(
      `https://api.github.com/repos/${repoFullName}/issues?state=${state}&per_page=50`,
      { headers: this.headers(token) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      number: number;
      title: string;
      body: string | null;
      state: 'open' | 'closed';
      html_url: string;
      labels: Array<{ name: string }>;
      pull_request?: unknown;
    }>;
    return data
      .filter((i) => !i.pull_request)
      .map((i) => ({ ...i, body: i.body || '' }));
  }

  async createOrReuseIssue(input: CreateGithubIssueInput): Promise<{
    issue: GithubIssueRecordDTO;
    created: boolean;
  }> {
    const token = this.getToken(input.workspaceId);
    const repoFullName =
      input.repoFullName || this.getMainRepoFullName(input.workspaceId);

    if (!token) {
      throw new Error(
        'GITHUB_TOKEN not configured. Add a valid token in Intelligence Settings to create GitHub Issues.',
      );
    }

    await this.ensureLabels(repoFullName, token);

    // Search open issues for duplicates before creating
    const openIssues = await this.listRemoteIssues(repoFullName, token, 'open');
    const duplicate = openIssues.find((iss) => {
      const sim = jaccardSimilarity(iss.title, input.title);
      return (
        sim >= 0.65 ||
        iss.title.toLowerCase().trim() === input.title.toLowerCase().trim()
      );
    });

    if (duplicate) {
      const saved = this.store.upsertGithubIssueRecord({
        workspaceId: input.workspaceId,
        repoFullName,
        issueNumber: duplicate.number,
        title: duplicate.title,
        body: duplicate.body,
        category: input.category,
        priority: input.priority,
        labels: duplicate.labels.map((l) => l.name),
        state: 'open',
        htmlUrl: duplicate.html_url,
      });
      return { issue: saved, created: false };
    }

    const bodyMd = [
      `## Problem / Improvement`,
      input.problem,
      '',
      `## Expected Behavior`,
      input.expectedBehavior,
      '',
      `## Acceptance Criteria`,
      ...input.acceptanceCriteria.map((c) => `- [ ] ${c}`),
      '',
      `---`,
      `Priority: \`${input.priority}\` · Tracked by VYNTRIX Autonomous Engineering`,
    ].join('\n');

    const res = await fetch(
      `https://api.github.com/repos/${repoFullName}/issues`,
      {
        method: 'POST',
        headers: this.headers(token),
        body: JSON.stringify({
          title: input.title,
          body: bodyMd,
          labels: [input.category],
        }),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(
        `GitHub Issue creation failed (${res.status}): ${txt}`,
      );
    }

    const created = (await res.json()) as {
      number: number;
      title: string;
      body: string | null;
      html_url: string;
      labels: Array<{ name: string }>;
    };

    const record = this.store.upsertGithubIssueRecord({
      workspaceId: input.workspaceId,
      repoFullName,
      issueNumber: created.number,
      title: created.title,
      body: created.body || bodyMd,
      category: input.category,
      priority: input.priority,
      labels: created.labels.map((l) => l.name),
      state: 'open',
      htmlUrl: created.html_url,
    });

    this.store.appendExecutionEvent({
      workspaceId: input.workspaceId,
      sourceType: 'github',
      sourceId: record.id,
      eventType: 'github.issue.created',
      payload: {
        repo: repoFullName,
        issueNumber: record.issueNumber,
        category: record.category,
      },
    });

    return { issue: record, created: true };
  }

  async closeVerifiedIssue(params: {
    workspaceId: string;
    repoFullName: string;
    issueNumber: number;
    commitSha: string;
    verificationSummary: string;
  }): Promise<void> {
    const token = this.getToken(params.workspaceId);
    if (!token) return;
    const headers = this.headers(token);

    await fetch(
      `https://api.github.com/repos/${params.repoFullName}/issues/${params.issueNumber}/comments`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          body: `Verified fix committed and pushed in \`${params.commitSha}\`.\n\n### Verification Evidence\n\`\`\`\n${params.verificationSummary.slice(0, 2000)}\n\`\`\``,
        }),
      },
    );

    await fetch(
      `https://api.github.com/repos/${params.repoFullName}/issues/${params.issueNumber}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ state: 'closed' }),
      },
    );

    const existing = this.store
      .listGithubIssues(params.workspaceId, params.repoFullName)
      .find((i) => i.issueNumber === params.issueNumber);
    if (existing) {
      this.store.upsertGithubIssueRecord({
        workspaceId: params.workspaceId,
        repoFullName: params.repoFullName,
        issueNumber: params.issueNumber,
        title: existing.title,
        body: existing.body,
        category: existing.category,
        priority: existing.priority,
        labels: existing.labels,
        state: 'closed',
        htmlUrl: existing.htmlUrl,
        linkedCommitSha: params.commitSha,
      });
    }
  }

  scanRepoFilesForSecrets(repoPath: string, relPaths: string[]): void {
    for (const rel of relPaths) {
      const lower = rel.toLowerCase();
      if (
        lower === '.env' ||
        lower.endsWith('.key') ||
        lower.endsWith('.db') ||
        lower.startsWith('data/')
      ) {
        throw new Error(`Security block: sensitive file cannot be staged (${rel})`);
      }
      const full = path.resolve(repoPath, rel);
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
      const content = fs.readFileSync(full, 'utf8');
      for (const pat of SECRET_PATTERNS) {
        if (pat.test(content)) {
          throw new Error(
            `Security block: potential secret pattern matched in ${rel}`,
          );
        }
      }
    }
  }

  private async runGit(repoPath: string, args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: repoPath,
      timeout: 25000,
    });
    return stdout.trim();
  }

  async commitPushAndVerify(params: {
    workspaceId: string;
    repoPath: string;
    repoFullName: string;
    filesToStage: string[];
    commitMessage: string;
    branch?: string;
  }): Promise<{
    commitSha: string;
    commitUrl: string;
    pushed: boolean;
    verifiedOnGithub: boolean;
  }> {
    const token = this.getToken(params.workspaceId);
    if (!token) {
      throw new Error('GITHUB_TOKEN is required to push and verify commits.');
    }
    if (params.filesToStage.length === 0) {
      throw new Error('Refusing empty commit with zero changed files.');
    }

    this.scanRepoFilesForSecrets(params.repoPath, params.filesToStage);

    const userName = await this.runGit(params.repoPath, [
      'config',
      'user.name',
    ]).catch(() => '');
    if (!userName) {
      await this.runGit(params.repoPath, ['config', 'user.name', 'VYNTRIX AI']);
      await this.runGit(params.repoPath, [
        'config',
        'user.email',
        'vyntrix@users.noreply.github.com',
      ]);
    }

    await this.runGit(params.repoPath, ['add', ...params.filesToStage]);

    // Refuse empty commit
    const stagedList = await this.runGit(params.repoPath, [
      'diff',
      '--cached',
      '--name-only',
    ]);
    if (!stagedList.trim()) {
      throw new Error('Refusing empty commit: no net changes staged.');
    }

    await this.runGit(params.repoPath, ['commit', '-m', params.commitMessage]);
    const commitSha = await this.runGit(params.repoPath, ['rev-parse', 'HEAD']);

    const branch =
      params.branch ||
      (await this.runGit(params.repoPath, [
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]).catch(() => 'main'));

    const remoteUrl = `https://github.com/${params.repoFullName}.git`;
    const remotes = await this.runGit(params.repoPath, ['remote']).catch(
      () => '',
    );
    if (!remotes.split(/\s+/).includes('origin')) {
      await this.runGit(params.repoPath, ['remote', 'add', 'origin', remoteUrl]);
    }

    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    await this.runGit(params.repoPath, [
      '-c',
      `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`,
      'push',
      '-u',
      'origin',
      branch,
    ]);

    // Verify commit actually exists on GitHub
    const verifyRes = await fetch(
      `https://api.github.com/repos/${params.repoFullName}/commits/${commitSha}`,
      { headers: this.headers(token) },
    );
    const verifiedOnGithub = verifyRes.ok;
    const commitUrl = `https://github.com/${params.repoFullName}/commit/${commitSha}`;

    this.store.appendExecutionEvent({
      workspaceId: params.workspaceId,
      sourceType: 'github',
      sourceId: params.repoFullName,
      eventType: verifiedOnGithub
        ? 'github.commit.verified'
        : 'github.commit.push_unverified',
      payload: { commitSha, branch, verifiedOnGithub },
    });

    return {
      commitSha,
      commitUrl,
      pushed: true,
      verifiedOnGithub,
    };
  }

  async syncAndGetOverview(
    workspaceId: string,
  ): Promise<GithubEcosystemOverview> {
    const mainFullName = this.getMainRepoFullName(workspaceId);
    const token = this.getToken(workspaceId);
    const botRepos = this.store.listBotRepositories(workspaceId);

    const overview: GithubEcosystemOverview = {
      connected: false,
      message: token
        ? 'Syncing...'
        : 'GITHUB_TOKEN not configured in Intelligence Settings.',
      mainRepo: {
        fullName: mainFullName,
        htmlUrl: `https://github.com/${mainFullName}`,
        defaultBranch: 'main',
        latestCommitSha: null,
        latestCommitMessage: null,
        latestCommitUrl: null,
        openIssues: 0,
        closedIssues: 0,
        openPullRequests: 0,
        latestWorkflow: null,
      },
      botRepositories: botRepos,
      issues: this.store.listGithubIssues(workspaceId),
      recentCommits: [],
      recentPullRequests: [],
    };

    if (!token) return overview;

    const headers = this.headers(token);
    try {
      const repoRes = await fetch(
        `https://api.github.com/repos/${mainFullName}`,
        { headers },
      );
      if (!repoRes.ok) {
        overview.message = `GitHub API returned HTTP ${repoRes.status} for ${mainFullName}`;
        return overview;
      }
      const repoJson = (await repoRes.json()) as {
        html_url: string;
        default_branch: string;
      };
      overview.connected = true;
      overview.message = `Connected to ${mainFullName}`;
      overview.mainRepo.htmlUrl = repoJson.html_url;
      overview.mainRepo.defaultBranch = repoJson.default_branch || 'main';

      // Commits
      const commitsRes = await fetch(
        `https://api.github.com/repos/${mainFullName}/commits?per_page=10`,
        { headers },
      );
      if (commitsRes.ok) {
        const commits = (await commitsRes.json()) as Array<{
          sha: string;
          html_url: string;
          commit: {
            message: string;
            author?: { name?: string; date?: string };
          };
        }>;
        if (commits[0]) {
          overview.mainRepo.latestCommitSha = commits[0].sha.slice(0, 8);
          overview.mainRepo.latestCommitMessage =
            commits[0].commit.message.split('\n')[0];
          overview.mainRepo.latestCommitUrl = commits[0].html_url;
        }
        for (const c of commits) {
          overview.recentCommits.push({
            repo: mainFullName,
            sha: c.sha.slice(0, 8),
            message: c.commit.message.split('\n')[0],
            author: c.commit.author?.name || 'VYNTRIX AI',
            date: c.commit.author?.date || '',
            url: c.html_url,
          });
        }
      }

      // Issues (open & closed)
      const issues = await this.listRemoteIssues(mainFullName, token, 'all');
      overview.mainRepo.openIssues = issues.filter(
        (i) => i.state === 'open',
      ).length;
      overview.mainRepo.closedIssues = issues.filter(
        (i) => i.state === 'closed',
      ).length;
      for (const iss of issues.slice(0, 30)) {
        const labelNames = iss.labels.map((l) => l.name);
        const cat = (labelNames.find((l) =>
          ISSUE_LABELS.some((il) => il.name === l),
        ) || 'enhancement') as IssueCategory;
        this.store.upsertGithubIssueRecord({
          workspaceId,
          repoFullName: mainFullName,
          issueNumber: iss.number,
          title: iss.title,
          body: iss.body,
          category: cat,
          priority: 'medium',
          labels: labelNames,
          state: iss.state,
          htmlUrl: iss.html_url,
        });
      }

      // PRs
      const prsRes = await fetch(
        `https://api.github.com/repos/${mainFullName}/pulls?state=all&per_page=10`,
        { headers },
      );
      if (prsRes.ok) {
        const prs = (await prsRes.json()) as Array<{
          number: number;
          title: string;
          state: string;
          html_url: string;
        }>;
        overview.mainRepo.openPullRequests = prs.filter(
          (p) => p.state === 'open',
        ).length;
        for (const p of prs) {
          overview.recentPullRequests.push({
            repo: mainFullName,
            number: p.number,
            title: p.title,
            state: p.state,
            url: p.html_url,
          });
        }
      }

      // Latest GitHub Actions workflow run
      const wfRes = await fetch(
        `https://api.github.com/repos/${mainFullName}/actions/runs?per_page=1`,
        { headers },
      );
      if (wfRes.ok) {
        const wfJson = (await wfRes.json()) as {
          workflow_runs?: Array<{
            name: string;
            status: string;
            conclusion: string | null;
            html_url: string;
            created_at: string;
          }>;
        };
        const latest = wfJson.workflow_runs?.[0];
        if (latest) {
          overview.mainRepo.latestWorkflow = {
            name: latest.name,
            status: latest.status,
            conclusion: latest.conclusion,
            htmlUrl: latest.html_url,
            createdAt: latest.created_at,
          };
        }
      }

      // Sync bot repositories metadata from GitHub
      for (const bot of botRepos) {
        const bRes = await fetch(
          `https://api.github.com/repos/${bot.fullName}`,
          { headers },
        ).catch(() => null);
        if (bRes && bRes.ok) {
          const bJson = (await bRes.json()) as {
            open_issues_count?: number;
            default_branch?: string;
            html_url?: string;
          };
          const bcRes = await fetch(
            `https://api.github.com/repos/${bot.fullName}/commits?per_page=1`,
            { headers },
          ).catch(() => null);
          const bcJson =
            bcRes && bcRes.ok
              ? ((await bcRes.json()) as Array<{
                  sha: string;
                  html_url: string;
                  commit: {
                    message: string;
                    author?: { name?: string; date?: string };
                  };
                }>)
              : [];

          if (bcJson[0]) {
            overview.recentCommits.push({
              repo: bot.fullName,
              sha: bcJson[0].sha.slice(0, 8),
              message: bcJson[0].commit.message.split('\n')[0],
              author: bcJson[0].commit.author?.name || 'VYNTRIX AI',
              date: bcJson[0].commit.author?.date || '',
              url: bcJson[0].html_url,
            });
          }

          this.store.upsertBotRepository({
            workspaceId,
            repoOwner: bot.repoOwner,
            repoName: bot.repoName,
            agentRole: bot.agentRole,
            description: bot.description,
            localPath: bot.localPath,
            htmlUrl: bJson.html_url || bot.htmlUrl,
            defaultBranch: bJson.default_branch || 'main',
            latestCommitSha: bcJson[0]?.sha.slice(0, 8) || bot.latestCommitSha,
            openIssuesCount: bJson.open_issues_count ?? bot.openIssuesCount,
            devStatus: 'active',
            technologies: bot.technologies,
            lastVerifiedAt: new Date().toISOString(),
          });
        }
      }

      overview.botRepositories = this.store.listBotRepositories(workspaceId);
      overview.issues = this.store.listGithubIssues(workspaceId);
      overview.recentCommits.sort((a, b) => b.date.localeCompare(a.date));
      return overview;
    } catch (err) {
      overview.message = err instanceof Error ? err.message : String(err);
      return overview;
    }
  }
}
