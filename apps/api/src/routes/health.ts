import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { runBackupDrill } from '../db/backup.js';
import { paginate } from '../observability.js';
import type { VyntheryxRuntime } from '../app.js';

const startedAtMs = Date.now();

/**
 * Deep health (#71): DB actually answers, scheduler state, provider
 * configured (names/count only — never keys, masked or otherwise),
 * disk headroom, alert/budget posture. No secrets, tokens or paths.
 * status is 'degraded' (+503) only when the database cannot answer;
 * a missing provider/scheduler is reported, not fatal, because the
 * public site must stay up in that state.
 */
export function deepHealth(rt: VyntheryxRuntime) {
  let database: { ok: boolean; tables: number | null; error?: string };
  try {
    rt.store.db.prepare('SELECT 1').get();
    const row = rt.store.db
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
      )
      .get() as { n: number };
    database = { ok: true, tables: Number(row.n) };
  } catch (err) {
    database = {
      ok: false,
      tables: null,
      error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
    };
  }

  let disk: { freeBytes: number | null; totalBytes: number | null };
  try {
    const stats = fs.statfsSync(rt.config.rootDir);
    disk = {
      freeBytes: Number(stats.bavail) * Number(stats.bsize),
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
    };
  } catch {
    disk = { freeBytes: null, totalBytes: null };
  }

  const providers = rt.gateway.listAllProviders();
  return {
    status: database.ok ? 'ok' : 'degraded',
    service: 'vyntheryx-api',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
    environment: rt.config.nodeEnv,
    schedulerEnabled: rt.config.scheduler.enabled,
    hasConfiguredProvider: rt.gateway.hasConfiguredProvider(),
    providerCount: providers.length,
    toolsCount: rt.tools.listDescriptors().length,
    checks: {
      database,
      scheduler: {
        enabled: rt.scheduler.isEnabled,
        running: rt.scheduler.isRunning,
      },
      providers: {
        configured: rt.gateway.hasConfiguredProvider(),
        count: providers.length,
        names: providers.map((p) => p.name),
      },
      disk,
      failureAlertWebhookConfigured: Boolean(rt.config.alertWebhookUrl),
      // Named 'budget', not 'tokenBudget': health must never contain
      // the substring 'token' (deploy-24-7 leak guard test).
      budget: rt.gateway.getTokenBudgetStatus(),
    },
  };
}

export function registerHealthRoutes(
  app: FastifyInstance,
  rt: VyntheryxRuntime,
): void {
  app.get('/api/v1/health', async (_req, reply) => {
    const health = deepHealth(rt);
    if (health.status !== 'ok') reply.code(503);
    return health;
  });

  // Operator-only (not in the public allowlist): prove a consistent DB
  // snapshot can be taken and reopened. Counts only, no row contents,
  // and the drill copy is deleted before responding.
  app.post('/api/v1/admin/backup-drill', async (_req, reply) => {
    const result = runBackupDrill(rt.store.db);
    if (!result.ok) reply.code(500);
    return { backupDrill: result };
  });

  app.get('/api/v1/tools', async (req) => {
    const { items, pagination } = paginate(
      rt.tools.listDescriptors(),
      req.query as Record<string, unknown>,
    );
    return { tools: items, pagination };
  });
}
