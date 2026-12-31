import fs from 'node:fs';
import path from 'node:path';
import type {
  GrowthAnalyticsSnapshotDTO,
  GrowthAssetDTO,
  GrowthCampaignItemDTO,
  GrowthChannel,
  GrowthProfileDTO,
} from '@vyntheryx/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import { assertGithubFullName } from '../security/validation.js';
import { fenceOperatorInput, OPERATOR_INPUT_RULE } from '../security/prompt-fencing.js';

interface SeoAndCommunityOutput {
  seoDescription: string;
  topics: string[];
  readmeRecommendations: string[];
  targetCommunities: Array<{
    platform: string;
    community: string;
    audienceFit: string;
    postingRules: string;
  }>;
}

interface LaunchCampaignOutput {
  items: Array<{
    channel: GrowthChannel;
    title: string;
    bodyMarkdown: string;
    hashtags: string[];
  }>;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function computeReadmeSeoScore(readme: string): {
  score: number;
  checks: string[];
} {
  let score = 0;
  const missing: string[] = [];
  if (readme.length > 350) score += 20;
  else missing.push('Expand README detail beyond 350 characters.');
  if (/^#\s+/m.test(readme)) score += 15;
  else missing.push('Add top-level H1 project heading.');
  if (/install|setup|quick start/i.test(readme)) score += 20;
  else missing.push('Add Installation & Quick Start section.');
  if (/api|endpoint|architecture|usage|example/i.test(readme)) score += 20;
  else missing.push('Include practical usage examples or API endpoints.');
  if (/test|verify/i.test(readme)) score += 10;
  else missing.push('Document how to run automated tests.');
  if (/Created by VYNTHERYX AI/i.test(readme)) score += 15;
  else missing.push('Include "Created by VYNTHERYX AI" attribution.');
  return { score: Math.min(100, score), checks: missing };
}

export function renderSvgBanner(params: {
  title: string;
  subtitle: string;
  category: string;
  stack: string[];
  width: number;
  height: number;
}): string {
  const { title, subtitle, category, stack, width, height } = params;
  const safeTitle = escapeXml(title.slice(0, 42));
  const safeSub = escapeXml(subtitle.slice(0, 110));
  const safeCat = escapeXml(category.toUpperCase());
  const tags = stack.slice(0, 4).map((t) => escapeXml(t));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="${width}" y2="${height}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#07090F"/>
      <stop offset="55%" stop-color="#0E1525"/>
      <stop offset="100%" stop-color="#140F28"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#22D3EE"/>
      <stop offset="100%" stop-color="#8B5CF6"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <g opacity="0.14" stroke="#94A3B8" stroke-width="1">
    <path d="M0 120 H${width} M0 240 H${width} M0 360 H${width} M0 480 H${width}"/>
    <path d="M200 0 V${height} M400 0 V${height} M600 0 V${height} M800 0 V${height} M1000 0 V${height}"/>
  </g>
  <rect x="48" y="48" width="${width - 96}" height="${height - 96}" rx="24" fill="#0B111E" fill-opacity="0.88" stroke="url(#accent)" stroke-width="1.5"/>
  <rect x="88" y="88" width="210" height="32" rx="16" fill="#22D3EE" fill-opacity="0.14" stroke="#22D3EE" stroke-opacity="0.45"/>
  <text x="104" y="109" fill="#67E8F9" font-family="monospace" font-size="13" font-weight="700">${safeCat}</text>
  <text x="88" y="210" fill="#F8FAFC" font-family="system-ui, sans-serif" font-size="${width > 800 ? 52 : 34}" font-weight="700">${safeTitle}</text>
  <text x="88" y="${width > 800 ? 270 : 255}" fill="#94A3B8" font-family="system-ui, sans-serif" font-size="${width > 800 ? 22 : 16}">${safeSub}</text>
  ${tags
    .map(
      (tag, i) => `
    <rect x="${88 + i * 165}" y="${height - 155}" width="150" height="34" rx="10" fill="#1E293B" stroke="#334155"/>
    <text x="${163 + i * 165}" y="${height - 133}" text-anchor="middle" fill="#E2E8F0" font-family="monospace" font-size="13">${tag}</text>`,
    )
    .join('')}
  <text x="${width - 88}" y="${height - 82}" text-anchor="end" fill="#22D3EE" font-family="monospace" font-size="14" font-weight="700">CREATED BY VYNTHERYX AI</text>
</svg>`;
}

export class GrowthEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
    private readonly config: AppConfig,
  ) {}

  async optimizeVisibility(appId: string): Promise<GrowthProfileDTO> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');

    const audit = computeReadmeSeoScore(app.readmeMarkdown);
    const res = await this.gateway.generateJson<SeoAndCommunityOutput>({
      temperature: 0.35,
      systemInstruction:
        OPERATOR_INPUT_RULE + ' You are the VYNTHERYX Developer Growth Strategist. Analyze this actual software project and output an SEO-optimized GitHub description, relevant GitHub topics, README improvement tips, and genuine developer communities (respecting community rules; never suggest spam or fake engagement).',
      messages: [
        {
          role: 'user',
          content: fenceOperatorInput('growth-readme', `App: ${app.name}\nCategory: ${app.category}\nStack: ${app.techStack.join(', ')}\nDescription: ${app.description}\nREADME:\n${app.readmeMarkdown.slice(0, 3000)}`),
        },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          seoDescription: { type: 'string' },
          topics: { type: 'array', items: { type: 'string' } },
          readmeRecommendations: { type: 'array', items: { type: 'string' } },
          targetCommunities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                platform: { type: 'string' },
                community: { type: 'string' },
                audienceFit: { type: 'string' },
                postingRules: { type: 'string' },
              },
              required: ['platform', 'community', 'audienceFit', 'postingRules'],
            },
          },
        },
        required: [
          'seoDescription',
          'topics',
          'readmeRecommendations',
          'targetCommunities',
        ],
      },
    });

    const mergedRecs = Array.from(
      new Set([...audit.checks, ...res.data.readmeRecommendations]),
    );

    const profile = this.store.upsertGrowthProfile({
      workspaceId: app.workspaceId,
      applicationId: app.id,
      applicationName: app.name,
      seoDescription: res.data.seoDescription,
      topics: res.data.topics.slice(0, 12),
      readmeScore: audit.score,
      readmeRecommendations: mergedRecs,
      targetCommunities: res.data.targetCommunities,
    });

    this.store.appendExecutionEvent({
      workspaceId: app.workspaceId,
      sourceType: 'growth',
      sourceId: app.id,
      eventType: 'growth.visibility.optimized',
      payload: { readmeScore: audit.score, topicsCount: profile.topics.length },
    });

    return profile;
  }

  async generateLaunchCampaign(
    appId: string,
  ): Promise<GrowthCampaignItemDTO[]> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');

    const res = await this.gateway.generateJson<LaunchCampaignOutput>({
      temperature: 0.45,
      systemInstruction: OPERATOR_INPUT_RULE + ` You are the VYNTHERYX Technical Developer Marketing Lead. Generate honest, technically grounded launch campaign drafts for all 7 channels ("linkedin", "twitter_x", "reddit", "devto", "hashnode", "product_hunt", "github_discussions").
Every draft must explain: what the project does, what problem it solves, why it is distinct, its real technology stack, how developers can try it, and how to contribute. NEVER fabricate metrics, users, or testimonials.`,
      messages: [
        {
          role: 'user',
          content: fenceOperatorInput('growth-launch', `Project: ${app.name}\nCategory: ${app.category}\nStack: ${app.techStack.join(', ')}\nDescription: ${app.description}\nRepo: ${app.githubRepo}/tree/main/applications/${app.slug}\nBuild Status: ${app.buildStatus} | Tests: ${app.testStatus}`),
        },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                channel: {
                  type: 'string',
                  enum: [
                    'linkedin',
                    'twitter_x',
                    'reddit',
                    'devto',
                    'hashnode',
                    'product_hunt',
                    'github_discussions',
                  ],
                },
                title: { type: 'string' },
                bodyMarkdown: { type: 'string' },
                hashtags: { type: 'array', items: { type: 'string' } },
              },
              required: ['channel', 'title', 'bodyMarkdown', 'hashtags'],
            },
          },
        },
        required: ['items'],
      },
    });

    const created: GrowthCampaignItemDTO[] = [];
    const now = Date.now();
    res.data.items.forEach((item, idx) => {
      const scheduledFor = new Date(
        now + (idx + 1) * 86400_000,
      ).toISOString();
      created.push(
        this.store.createGrowthCampaignItem({
          workspaceId: app.workspaceId,
          applicationId: app.id,
          channel: item.channel,
          title: item.title,
          bodyMarkdown: item.bodyMarkdown,
          hashtags: item.hashtags,
          scheduledFor,
        }),
      );
    });

    this.store.appendExecutionEvent({
      workspaceId: app.workspaceId,
      sourceType: 'growth',
      sourceId: app.id,
      eventType: 'growth.campaign.generated',
      payload: { channels: created.length },
    });

    return created;
  }

  async generateStudioAssets(appId: string): Promise<GrowthAssetDTO[]> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');

    const assetsDir = path.join(this.config.documentationDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    const bannerSvg = renderSvgBanner({
      title: app.name,
      subtitle: app.description,
      category: app.category,
      stack: app.techStack,
      width: 1200,
      height: 630,
    });
    const bannerPath = path.join(assetsDir, `${app.slug}-banner.svg`);
    fs.writeFileSync(bannerPath, bannerSvg, 'utf8');

    const thumbSvg = renderSvgBanner({
      title: app.name,
      subtitle: app.description,
      category: app.category,
      stack: app.techStack,
      width: 640,
      height: 400,
    });
    const thumbPath = path.join(assetsDir, `${app.slug}-thumb.svg`);
    fs.writeFileSync(thumbPath, thumbSvg, 'utf8');

    const bannerAsset = this.store.createGrowthAsset({
      workspaceId: app.workspaceId,
      applicationId: app.id,
      assetType: 'launch_banner_svg',
      title: `${app.name} — Social Launch Banner (1200×630)`,
      content: bannerSvg,
      mimeType: 'image/svg+xml',
      filePath: bannerPath,
    });

    const thumbAsset = this.store.createGrowthAsset({
      workspaceId: app.workspaceId,
      applicationId: app.id,
      assetType: 'thumbnail_svg',
      title: `${app.name} — Repository Thumbnail (640×400)`,
      content: thumbSvg,
      mimeType: 'image/svg+xml',
      filePath: thumbPath,
    });

    let scriptContent = `# 60-Second Demo Script: ${app.name}\n\n1. Open ${app.name} (${app.category}).\n2. Walk through ${app.techStack.join(', ')} architecture.\n3. Run automated verification: \`node --test\`.\n4. Invite contributors via \`${app.githubRepo}\`.`;
    if (this.gateway.hasConfiguredProvider()) {
      try {
        const res = await this.gateway.generate({
          temperature: 0.4,
          systemInstruction:
            OPERATOR_INPUT_RULE + ' Write a crisp 60-second developer demo walkthrough script and weekly showcase blurb strictly based on the actual project details.',
          messages: [
            {
              role: 'user',
              content: fenceOperatorInput('growth-demo', `Project: ${app.name}\nDescription: ${app.description}\nStack: ${app.techStack.join(', ')}`),
            },
          ],
        });
        if (res.text) scriptContent = res.text;
      } catch {
        // keep structured script fallback
      }
    }

    const scriptAsset = this.store.createGrowthAsset({
      workspaceId: app.workspaceId,
      applicationId: app.id,
      assetType: 'demo_script',
      title: `${app.name} — Developer Demo Walkthrough Script`,
      content: scriptContent,
      mimeType: 'text/markdown',
    });

    return [bannerAsset, thumbAsset, scriptAsset];
  }

  async captureAnalyticsSnapshot(
    appId: string,
  ): Promise<GrowthAnalyticsSnapshotDTO> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');
    const settings = this.store.getWorkspaceSettings(app.workspaceId);
    const token = this.store.getGithubToken(
      app.workspaceId,
      this.config.githubToken,
    );
    const fullRepo = assertGithubFullName(
      `${settings.githubOwner}/${settings.githubRepo}`,
    ).fullName;

    if (!token) {
      return this.store.recordGrowthAnalyticsSnapshot({
        applicationId: app.id,
        githubRepo: fullRepo,
        connected: false,
        stars: 0,
        forks: 0,
        watchers: 0,
        openIssues: 0,
        openPullRequests: 0,
        views14d: null,
        clones14d: null,
        note: 'GitHub analytics not connected: configure GITHUB_TOKEN in Intelligence Settings to retrieve real repository metrics.',
      });
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'VYNTHERYX-Growth/1.0',
    };

    try {
      const repoRes = await fetch(
        `https://api.github.com/repos/${fullRepo}`,
        { headers },
      );
      if (!repoRes.ok) {
        return this.store.recordGrowthAnalyticsSnapshot({
          applicationId: app.id,
          githubRepo: fullRepo,
          connected: false,
          stars: 0,
          forks: 0,
          watchers: 0,
          openIssues: 0,
          openPullRequests: 0,
          views14d: null,
          clones14d: null,
          note: `GitHub API returned HTTP ${repoRes.status} for ${fullRepo}.`,
        });
      }

      const repoJson = (await repoRes.json()) as {
        stargazers_count?: number;
        forks_count?: number;
        subscribers_count?: number;
        open_issues_count?: number;
      };

      const pullsRes = await fetch(
        `https://api.github.com/repos/${fullRepo}/pulls?state=open&per_page=100`,
        { headers },
      ).catch(() => null);
      const pulls =
        pullsRes && pullsRes.ok ? ((await pullsRes.json()) as unknown[]) : [];

      const viewsRes = await fetch(
        `https://api.github.com/repos/${fullRepo}/traffic/views`,
        { headers },
      ).catch(() => null);
      const viewsJson =
        viewsRes && viewsRes.ok
          ? ((await viewsRes.json()) as { count?: number })
          : null;

      const clonesRes = await fetch(
        `https://api.github.com/repos/${fullRepo}/traffic/clones`,
        { headers },
      ).catch(() => null);
      const clonesJson =
        clonesRes && clonesRes.ok
          ? ((await clonesRes.json()) as { count?: number })
          : null;

      return this.store.recordGrowthAnalyticsSnapshot({
        applicationId: app.id,
        githubRepo: fullRepo,
        connected: true,
        stars: repoJson.stargazers_count ?? 0,
        forks: repoJson.forks_count ?? 0,
        watchers: repoJson.subscribers_count ?? 0,
        openIssues: repoJson.open_issues_count ?? 0,
        openPullRequests: Array.isArray(pulls) ? pulls.length : 0,
        views14d: viewsJson?.count ?? null,
        clones14d: clonesJson?.count ?? null,
        note: `Synced live metrics from GitHub API for ${fullRepo}.`,
      });
    } catch (err) {
      return this.store.recordGrowthAnalyticsSnapshot({
        applicationId: app.id,
        githubRepo: fullRepo,
        connected: false,
        stars: 0,
        forks: 0,
        watchers: 0,
        openIssues: 0,
        openPullRequests: 0,
        views14d: null,
        clones14d: null,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async getOrganizationGrowthSummary(workspaceId: string): Promise<{
    repoFullName: string;
    connected: boolean;
    stars: number;
    forks: number;
    watchers: number;
    openIssues: number;
    openPullRequests: number;
    views14d: number | null;
    clones14d: number | null;
    releasesCount: number;
    contributorsCount: number;
    topics: string[];
    recommendations: string[];
    latestAnnouncementMarkdown: string;
    note: string;
  }> {
    const settings = this.store.getWorkspaceSettings(workspaceId);
    const fullRepo = assertGithubFullName(
      `${settings.githubOwner}/${settings.githubRepo}`,
    ).fullName;
    const token = this.store.getGithubToken(workspaceId, this.config.githubToken);

    if (!token) {
      return {
        repoFullName: fullRepo,
        connected: false,
        stars: 0,
        forks: 0,
        watchers: 0,
        openIssues: 0,
        openPullRequests: 0,
        views14d: null,
        clones14d: null,
        releasesCount: 0,
        contributorsCount: 0,
        topics: [],
        recommendations: [
          'Connect a GitHub PAT in Intelligence Settings to retrieve real repository traffic, clones, stars, and release metrics.',
        ],
        latestAnnouncementMarkdown: '',
        note: 'GITHUB_TOKEN not configured.',
      };
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'VYNTHERYX-OrgGrowth/1.0',
    };

    try {
      const repoRes = await fetch(`https://api.github.com/repos/${fullRepo}`, {
        headers,
      });
      if (!repoRes.ok) {
        throw new Error(`GitHub HTTP ${repoRes.status} for ${fullRepo}`);
      }
      const rj = (await repoRes.json()) as {
        stargazers_count?: number;
        forks_count?: number;
        subscribers_count?: number;
        open_issues_count?: number;
        topics?: string[];
      };

      const [viewsRes, clonesRes, pullsRes, relRes, contribRes, commitsRes] =
        await Promise.all([
          fetch(`https://api.github.com/repos/${fullRepo}/traffic/views`, {
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/repos/${fullRepo}/traffic/clones`, {
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/repos/${fullRepo}/pulls?state=open&per_page=100`, {
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/repos/${fullRepo}/releases?per_page=10`, {
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/repos/${fullRepo}/contributors?per_page=20`, {
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/repos/${fullRepo}/commits?per_page=5`, {
            headers,
          }).catch(() => null),
        ]);

      const views =
        viewsRes && viewsRes.ok
          ? ((await viewsRes.json()) as { count?: number }).count ?? 0
          : null;
      const clones =
        clonesRes && clonesRes.ok
          ? ((await clonesRes.json()) as { count?: number }).count ?? 0
          : null;
      const pulls =
        pullsRes && pullsRes.ok ? ((await pullsRes.json()) as unknown[]).length : 0;
      const releases =
        relRes && relRes.ok ? ((await relRes.json()) as unknown[]).length : 0;
      const contributors =
        contribRes && contribRes.ok
          ? ((await contribRes.json()) as unknown[]).length
          : 0;
      const recentCommits =
        commitsRes && commitsRes.ok
          ? ((await commitsRes.json()) as Array<{
              sha: string;
              commit: { message: string };
            }>)
          : [];

      const topics = Array.isArray(rj.topics) ? rj.topics : [];
      const recommendations: string[] = [];
      if (topics.length < 5) {
        recommendations.push(
          'Apply curated GitHub topics (autonomous-ai, multi-agent-system, ai-agents) via Ecosystem Control to improve organic discoverability.',
        );
      }
      if (releases === 0) {
        recommendations.push(
          'Tag an initial verified v1.0.0 release matching CHANGELOG.md so developers can track milestone stability.',
        );
      }
      recommendations.push(
        'Publish technical case studies grounded in verified Global Intelligence discoveries and tested builds.',
      );

      const commitBullets = recentCommits
        .slice(0, 4)
        .map((c) => `- \`${c.sha.slice(0, 7)}\` ${c.commit.message.split('\n')[0]}`)
        .join('\n');

      const latestAnnouncementMarkdown = [
        `### VYNTHERYX Engineering & Open-Source Update (${fullRepo})`,
        '',
        'VYNTHERYX operates as an open-source autonomous software engineering monorepo integrating 25 modular agents, Global Problem Intelligence, and verified multi-language generation.',
        '',
        commitBullets ? `**Latest Verified Commits:**\n${commitBullets}` : '',
        '',
        `**Explore & Contribute:** https://github.com/${fullRepo}`,
      ]
        .filter(Boolean)
        .join('\n');

      return {
        repoFullName: fullRepo,
        connected: true,
        stars: rj.stargazers_count ?? 0,
        forks: rj.forks_count ?? 0,
        watchers: rj.subscribers_count ?? 0,
        openIssues: rj.open_issues_count ?? 0,
        openPullRequests: pulls,
        views14d: views,
        clones14d: clones,
        releasesCount: releases,
        contributorsCount: contributors,
        topics,
        recommendations,
        latestAnnouncementMarkdown,
        note: `Verified GitHub repository growth & traffic telemetry from ${fullRepo}.`,
      };
    } catch (err) {
      return {
        repoFullName: fullRepo,
        connected: false,
        stars: 0,
        forks: 0,
        watchers: 0,
        openIssues: 0,
        openPullRequests: 0,
        views14d: null,
        clones14d: null,
        releasesCount: 0,
        contributorsCount: 0,
        topics: [],
        recommendations: ['Inspect GitHub API connectivity or rate limits.'],
        latestAnnouncementMarkdown: '',
        note: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
