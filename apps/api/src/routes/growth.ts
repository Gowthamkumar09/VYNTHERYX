import type { FastifyInstance } from 'fastify';
import type { VyntheryxRuntime } from '../app.js';
import {
  growthPersistenceNote,
  repoGrowthProfiles,
} from '../engine/sidebar-rehydrate.js';

export function registerGrowthRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/growth/overview', async (req) => {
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
    const profiles = [...liveProfiles, ...repoProfiles];
    const campaigns = rt.store.listGrowthCampaigns(wsId, applicationId);
    const assets = rt.store.listGrowthAssets(wsId, applicationId);
    const targetAppId = applicationId || apps[0]?.id;
    const analytics = targetAppId
      ? rt.store.listGrowthAnalytics(targetAppId)
      : [];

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
      persistence: growthPersistenceNote(
        liveProfiles.length,
        repoProfiles.length,
        apps.length,
      ),
    };
  });

  app.post('/api/v1/growth/applications/:appId/optimize', async (req) => {
    const { appId } = req.params as { appId: string };
    const profile = await rt.growth.optimizeVisibility(appId);
    return { profile };
  });

  app.post('/api/v1/growth/applications/:appId/campaign', async (req) => {
    const { appId } = req.params as { appId: string };
    const items = await rt.growth.generateLaunchCampaign(appId);
    return { items };
  });

  app.post('/api/v1/growth/applications/:appId/studio', async (req) => {
    const { appId } = req.params as { appId: string };
    const assets = await rt.growth.generateStudioAssets(appId);
    return { assets };
  });

  app.post('/api/v1/growth/applications/:appId/analytics', async (req) => {
    const { appId } = req.params as { appId: string };
    const snapshot = await rt.growth.captureAnalyticsSnapshot(appId);
    return { snapshot };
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
    return { item: updated };
  });
}
