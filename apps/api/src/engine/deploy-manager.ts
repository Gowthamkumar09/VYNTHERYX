import type { DeploymentTargetDTO } from '@vyntheryx/shared';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import type { AppRunner } from './app-runner.js';
import { fetchPublicUrl, readResponseTextCapped } from '../security/ssrf.js';

export class DeployManagerEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly runner: AppRunner,
    private readonly config: AppConfig,
  ) {}

  getProviderReadiness(workspaceId: string): Array<{
    provider: DeploymentTargetDTO['provider'];
    configured: boolean;
    requiredConfig: string;
    note: string;
  }> {
    const settings = this.store.getWorkspaceSettings(workspaceId);
    const hasWebhook = Boolean(settings.deployWebhookUrl?.trim());
    return [
      {
        provider: 'local_isolated',
        configured: true,
        requiredConfig: 'Local Node.js >= 24 isolated child process',
        note: 'Executes verified applications on ephemeral ports with /health probes.',
      },
      {
        provider: 'render',
        configured: Boolean(
          process.env.RENDER_DEPLOY_HOOK_URL ||
            process.env.RENDER_EXTERNAL_URL ||
            hasWebhook,
        ),
        requiredConfig: 'RENDER_DEPLOY_HOOK_URL or Settings -> deployWebhookUrl',
        note: process.env.RENDER_EXTERNAL_URL
          ? `This service is live on Render at ${process.env.RENDER_EXTERNAL_URL} (env injected by Render).`
          : 'Supported via render.yaml blueprint & Render deploy hook.',
      },
      {
        provider: 'vercel',
        configured: Boolean(process.env.VERCEL_TOKEN && process.env.VERCEL_DEPLOY_HOOK_URL),
        requiredConfig: 'VERCEL_TOKEN & VERCEL_DEPLOY_HOOK_URL',
        note: 'Deploy static/SSR builds via Vercel REST deploy hook.',
      },
      {
        provider: 'netlify',
        configured: Boolean(process.env.NETLIFY_AUTH_TOKEN && process.env.NETLIFY_BUILD_HOOK_URL),
        requiredConfig: 'NETLIFY_AUTH_TOKEN & NETLIFY_BUILD_HOOK_URL',
        note: 'Trigger verified Netlify builds via build hook.',
      },
      {
        provider: 'cloudflare_pages',
        configured: Boolean(
          process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_PAGES_HOOK_URL,
        ),
        requiredConfig: 'CLOUDFLARE_API_TOKEN & CLOUDFLARE_PAGES_HOOK_URL',
        note: 'Edge web deployment via Cloudflare Pages webhook.',
      },
    ];
  }

  async deployApplication(params: {
    workspaceId: string;
    applicationId: string;
    provider: DeploymentTargetDTO['provider'];
  }): Promise<DeploymentTargetDTO> {
    const app = this.store.getApplication(params.applicationId);
    if (!app) throw new Error(`Application "${params.applicationId}" not found.`);

    if (app.buildStatus !== 'passed' || app.testStatus !== 'passed') {
      return this.store.upsertDeploymentTarget({
        workspaceId: params.workspaceId,
        applicationId: app.id,
        provider: params.provider,
        status: 'failed',
        note: 'Blocked deployment: application must pass build and test checks before deployment.',
      });
    }

    if (params.provider === 'local_isolated') {
      const started = await this.runner.startApp(app.id);
      if (!started.previewUrl) {
        return this.store.upsertDeploymentTarget({
          workspaceId: params.workspaceId,
          applicationId: app.id,
          provider: 'local_isolated',
          status: 'failed',
          note: 'Local isolated process did not expose a previewUrl.',
        });
      }
      const t0 = Date.now();
      try {
        const res = await fetch(`${started.previewUrl}/health`, {
          signal: AbortSignal.timeout(5000),
        });
        const latencyMs = Date.now() - t0;
        const target = this.store.upsertDeploymentTarget({
          workspaceId: params.workspaceId,
          applicationId: app.id,
          provider: 'local_isolated',
          status: res.ok ? 'deployed' : 'failed',
          liveUrl: started.previewUrl,
          healthHttpStatus: res.status,
          healthLatencyMs: latencyMs,
          note: res.ok
            ? `Verified live /health probe (${res.status}) in ${latencyMs}ms.`
            : `Health probe failed with HTTP ${res.status}.`,
        });
        this.store.appendExecutionEvent({
          workspaceId: params.workspaceId,
          sourceType: 'deployment',
          sourceId: app.id,
          eventType: res.ok ? 'deployment.verified' : 'deployment.failed',
          payload: { provider: params.provider, liveUrl: started.previewUrl, latencyMs },
        });
        return target;
      } catch (err) {
        return this.store.upsertDeploymentTarget({
          workspaceId: params.workspaceId,
          applicationId: app.id,
          provider: 'local_isolated',
          status: 'failed',
          liveUrl: started.previewUrl,
          note: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Cloud provider adapter checks (honest about missing external secrets)
    const settings = this.store.getWorkspaceSettings(params.workspaceId);
    const hookUrl =
      params.provider === 'render'
        ? process.env.RENDER_DEPLOY_HOOK_URL || settings.deployWebhookUrl
        : params.provider === 'vercel'
          ? process.env.VERCEL_DEPLOY_HOOK_URL
          : params.provider === 'netlify'
            ? process.env.NETLIFY_BUILD_HOOK_URL
            : process.env.CLOUDFLARE_PAGES_HOOK_URL;

    if (!hookUrl) {
      return this.store.upsertDeploymentTarget({
        workspaceId: params.workspaceId,
        applicationId: app.id,
        provider: params.provider,
        status: 'not_configured',
        note: `Cannot deploy to ${params.provider}: external deploy hook / token not configured. Use local_isolated or set ${params.provider.toUpperCase()} environment credentials.`,
      });
    }

    // Deploy hooks are operator/env configured, but still SSRF-checked
    // with per-redirect revalidation so a stored hook URL cannot POST
    // into loopback/metadata/internal services.
    let res: Response;
    try {
      ({ res } = await fetchPublicUrl(hookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'VYNTHERYX',
          application: app.slug,
          repo: `${settings.githubOwner}/${settings.githubRepo}`,
          commitSha: app.latestCommitSha || this.config.port,
        }),
        signal: AbortSignal.timeout(10000),
      }));
    } catch (err) {
      return this.store.upsertDeploymentTarget({
        workspaceId: params.workspaceId,
        applicationId: app.id,
        provider: params.provider,
        status: 'failed',
        note: `Deploy webhook refused/failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    if (!res.ok) {
      await readResponseTextCapped(res, 8192).catch(() => undefined);
      return this.store.upsertDeploymentTarget({
        workspaceId: params.workspaceId,
        applicationId: app.id,
        provider: params.provider,
        status: 'failed',
        note: `Deploy webhook returned HTTP ${res.status}.`,
      });
    }

    const rawData = (await readResponseTextCapped(res, 65536).catch(() => ({ text: '{}' }))).text;
    let data: { url?: string } = {};
    try { data = JSON.parse(rawData || '{}') as { url?: string }; } catch { data = {}; }
    return this.store.upsertDeploymentTarget({
      workspaceId: params.workspaceId,
      applicationId: app.id,
      provider: params.provider,
      status: data.url ? 'deployed' : 'deploying',
      liveUrl: data.url || null,
      note: data.url
        ? `Webhook accepted; live URL reported at ${data.url}`
        : `Webhook accepted (HTTP ${res.status}); awaiting provider build completion.`,
    });
  }
}
