import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import { roleAtLeast, type SessionIdentity } from '../security/auth-hardening.js';
import { repoGrowthProfiles } from '../engine/sidebar-rehydrate.js';

export function registerGrowthRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  // VY-014: trust the global hook's resolved identity (primary admin
  // AND named operator/admin accounts) instead of re-checking only
  // the primary token / v1 session, which hid operator data from
  // named accounts. Viewer stays non-operator for sensitive fields.
  // No-token local dev keeps its previous loopback-operator behaviour.
  const isOperator = (req: object) => {
    const identity = (req as { operatorIdentity?: SessionIdentity }).operatorIdentity;
    if (identity) return roleAtLeast(identity.role, 'operator');
    const { apiToken, operatorAccounts, isProduction } = rt.config;
    return !apiToken && operatorAccounts.length === 0 && !isProduction;
  };

  app.get('/api/v1/growth/overview', async (req) => {
    const operator = isOperator(req);
    if (operator) await rt.stateVault.hydrate();
    const { workspaceId, applicationId } = req.query as {
      workspaceId?: string;
      applicationId?: string;
    };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) {
      return {
        profiles: [],
        campaigns: [],
        assets: [],
        analytics: [],
        recommendations: [],
      };
    }

    const apps = rt.store.listApplications(wsId);
    const liveProfiles = rt.store.listGrowthProfiles(wsId);
    // Repo rehydration: README-derived profiles refill the page after
    // a free-host DB reset; live operator profiles always win.
    const repoProfiles = repoGrowthProfiles(
      rt.config.rootDir,
      wsId,
      apps,
      new Set(liveProfiles.map((profile) => profile.applicationId)),
    );
    const profiles = operator ? [...liveProfiles, ...repoProfiles] : repoProfiles;
    const campaigns = operator ? rt.store.listGrowthCampaigns(wsId, applicationId) : [];
    const assets = operator ? rt.store.listGrowthAssets(wsId, applicationId) : [];
    const targetAppId = applicationId || apps[0]?.id;
    const analytics =
      operator && targetAppId ? rt.store.listGrowthAnalytics(targetAppId) : [];

    const recommendations: string[] = [];
    for (const appItem of apps) {
      const prof = profiles.find((p) => p.applicationId === appItem.id);
      if (!prof) {
        recommendations.push(
          `Run Visibility & SEO Optimization on "${appItem.name}" to audit README quality and discover developer communities.`,
        );
      } else if (prof.readmeScore < 85) {
        recommendations.push(
          `Improve "${appItem.name}" README score (${prof.readmeScore}/100): ${prof.readmeRecommendations[0] || 'add examples and tests.'}`,
        );
      }
      const appCamps = campaigns.filter((c) => c.applicationId === appItem.id);
      if (appCamps.length === 0 && appItem.testStatus === 'passed') {
        recommendations.push(
          `Generate a Launch Campaign & Content Studio banners for verified app "${appItem.name}".`,
        );
      }
    }

    return {
      profiles,
      campaigns,
      assets,
      analytics,
      recommendations,
      persistence: {
        liveProfiles: operator ? liveProfiles.length : 0,
        repoProfiles: repoProfiles.length,
        applications: apps.length,
        source: operator
          ? 'Operator Growth rows sync to the encrypted GitHub state vault and restore after a host restart when configured. Repo profiles derive from committed READMEs.'
          : 'Public view: repo-derived profiles only. Operator campaigns, assets and analytics are not exposed to visitors.',
        vault: operator ? rt.stateVault.status() : undefined,
      },
    };
  });

  app.post('/api/v1/growth/applications/:appId/optimize', async (req) => {
    const { appId } = req.params as { appId: string };
    const profile = await rt.growth.optimizeVisibility(appId);
    const vault = await rt.stateVault.syncNow();
    return { profile, vault };
  });

  app.post('/api/v1/growth/applications/:appId/campaign', async (req) => {
    const { appId } = req.params as { appId: string };
    const items = await rt.growth.generateLaunchCampaign(appId);
    const vault = await rt.stateVault.syncNow();
    return { items, vault };
  });

  app.post('/api/v1/growth/applications/:appId/studio', async (req) => {
    const { appId } = req.params as { appId: string };
    const assets = await rt.growth.generateStudioAssets(appId);
    const vault = await rt.stateVault.syncNow();
    return { assets, vault };
  });

  app.post('/api/v1/growth/applications/:appId/analytics', async (req) => {
    const { appId } = req.params as { appId: string };
    const snapshot = await rt.growth.captureAnalyticsSnapshot(appId);
    const vault = await rt.stateVault.syncNow();
    return { snapshot, vault };
  });

  app.get('/api/v1/growth/org', async (req) => {
    const { workspaceId } = req.query as { workspaceId?: string };
    const wsId = workspaceId || rt.store.listWorkspaces()[0]?.id;
    if (!wsId) return { summary: null };
    const summary = await rt.growth.getOrganizationGrowthSummary(wsId);
    return { summary };
  });

  app.patch('/api/v1/growth/campaigns/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { approvalStatus, scheduledFor } = (req.body || {}) as {
      approvalStatus:
        | 'pending_approval'
        | 'approved'
        | 'published'
        | 'rejected';
      scheduledFor?: string | null;
    };
    const updated = rt.store.updateGrowthCampaignStatus(
      id,
      approvalStatus,
      scheduledFor,
    );
    if (!updated) {
      return reply.code(404).send({ error: 'Campaign item not found' });
    }
    const vault = await rt.stateVault.syncNow();
    return { item: updated, vault };
  });
}
