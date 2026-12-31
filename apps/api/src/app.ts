import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import type { ProviderType } from '@vyntheryx/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { EmbeddingService } from './ai/embeddings.js';
import { ModelGateway } from './ai/gateway.js';
import {
  type ProviderAdapter,
  ProviderExecutionError,
  ProviderNotConfiguredError,
} from './ai/types.js';
import { type AppConfig, loadConfig } from './config.js';
import { openDatabase } from './db/connection.js';
import { VyntheryxStore } from './db/repositories.js';
import { AgentRegistryService } from './engine/agent-registry.js';
import { AutonomousAppFactory } from './engine/app-factory.js';
import { rehydrateApplicationsFromDisk } from './engine/application-rehydrate.js';
import { AppRunner } from './engine/app-runner.js';
import { BotPublisherEngine } from './engine/bot-publisher.js';
import { BugIntelligenceEngine } from './engine/bug-repair.js';
import { CognitiveEngine } from './engine/cognitive-engine.js';
import { DailyEngineeringEngine } from './engine/daily-engineering.js';
import { recordRouteLatency } from './engine/route-latency.js';
import { DeployManagerEngine } from './engine/deploy-manager.js';
import { GitHubControlEngine } from './engine/github-control.js';
import { GithubEcosystemEngine } from './engine/github-ecosystem.js';
import { GlobalIntelligenceEngine } from './engine/global-intelligence.js';
import { GrowthEngine } from './engine/growth-engine.js';
import { MultiAgentOrchestrator } from './engine/orchestrator.js';
import { DailyAutonomousScheduler } from './engine/scheduler.js';
import { ThinkSpaceAI } from './engine/thinkspace-ai.js';
import { registerAdvancedRoutes } from './routes/advanced.js';
import { registerAgentRoutes } from './routes/agents.js';
import { registerApplicationRoutes } from './routes/applications.js';
import { registerBugRoutes } from './routes/bugs.js';
import { registerCognitiveRoutes } from './routes/cognitive.js';
import { registerDeploymentRoutes } from './routes/deployment.js';
import { registerEcosystemRoutes } from './routes/ecosystem.js';
import { registerGithubRoutes } from './routes/github.js';
import { registerGlobalRoutes } from './routes/global.js';
import { registerGrowthRoutes } from './routes/growth.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMemoryRoutes } from './routes/memory.js';
import { registerOrchestrationRoutes } from './routes/orchestrations.js';
import { registerProviderRoutes } from './routes/providers.js';
import { registerSchedulerRoutes } from './routes/scheduler.js';
import { registerThinkSpaceRoutes } from './routes/thinkspaces.js';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import {
  OPERATOR_SESSION_TTL_MS as SESSION_TTL_MS,
  OperatorSessionStore,
  RateLimiter,
} from './security/auth-hardening.js';
import { redactSecrets, ValidationError } from './security/validation.js';
import {
  canonicalPathname,
  OPERATOR_COOKIE,
  parseCookie,
  tokenMatches,
} from './security/operator-session.js';
import { OperatorStateVault } from './engine/operator-state-vault.js';
import { FailureAlerter } from './engine/failure-alert.js';
import {
  logEvent,
  newRequestId,
  sanitizeRequestId,
  shouldGzip,
} from './observability.js';

export {
  canonicalPathname,
  canonicalPathname as normalizedPathname,
  mintOperatorSession,
  OPERATOR_COOKIE,
  OPERATOR_SESSION_TTL_MS,
  operatorSessionValid,
  parseCookie,
  tokenMatches,
} from './security/operator-session.js';
import { SecretVault } from './security/vault.js';
import { ToolRegistry } from './tools/registry.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

export interface VyntheryxRuntime {
  config: AppConfig;
  store: VyntheryxStore;
  vault: SecretVault;
  gateway: ModelGateway;
  embeddings: EmbeddingService;
  tools: ToolRegistry;
  cognitive: CognitiveEngine;
  thinkspaceAI: ThinkSpaceAI;
  orchestrator: MultiAgentOrchestrator;
  runner: AppRunner;
  factory: AutonomousAppFactory;
  bugEngine: BugIntelligenceEngine;
  github: GitHubControlEngine;
  ecosystem: GithubEcosystemEngine;
  botPublisher: BotPublisherEngine;
  agentRegistry: AgentRegistryService;
  globalIntel: GlobalIntelligenceEngine;
  deployManager: DeployManagerEngine;
  dailyEngineering: DailyEngineeringEngine;
  scheduler: DailyAutonomousScheduler;
  growth: GrowthEngine;
  stateVault: OperatorStateVault;
  failureAlerter: FailureAlerter;
  close: () => void;
}

/**
 * Cache policy for the built web app. Vite asset filenames are content
 * hashed, so they can be cached forever; index.html must revalidate so a
 * new deploy is picked up immediately. API responses are never cached here.
 */
export function cacheControlForStaticPath(pathname: string): string {
  const normalized = pathname.replace(/\\/g, '/');
  if (normalized.includes('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (normalized.endsWith('index.html') || normalized.endsWith('/')) {
    return 'no-cache';
  }
  if (normalized.endsWith('favicon.svg')) {
    return 'public, max-age=86400';
  }
  return 'public, max-age=3600';
}

/** Strict CSP: self + Google Fonts only; no inline scripts, no framing. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

export interface BuildAppOptions {
  configOverrides?: Partial<AppConfig>;
  customAdapters?: Partial<Record<ProviderType, ProviderAdapter>>;
  masterKeyBuffer?: Buffer;
  disableScheduler?: boolean;
}

export function createRuntime(options: BuildAppOptions = {}): VyntheryxRuntime {
  const config = loadConfig(options.configOverrides);
  const db = openDatabase(config.dbPath);
  const vault = new SecretVault(options.masterKeyBuffer ?? config.keyPath);
  const store = new VyntheryxStore(db, vault);
  store.bootstrapDefaults();
  // Ephemeral host disk wipes generated_applications on restart; the
  // committed applications/ folders are the durable truth. Rebuild the
  // DB index from disk so Library/App Repo/Factory/Deployment show the
  // real apps instead of 0. Never block startup on a scan failure.
  try {
    rehydrateApplicationsFromDisk(store, config);
  } catch (err) {
    logEvent('error', 'applications_rehydration_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const gateway = new ModelGateway(store, config, options.customAdapters);
  const embeddings = new EmbeddingService(gateway);
  const tools = new ToolRegistry(store, embeddings);
  const cognitive = new CognitiveEngine(store, gateway, tools, embeddings);
  const thinkspaceAI = new ThinkSpaceAI(store, gateway);
  const orchestrator = new MultiAgentOrchestrator(store, gateway, tools);
  const runner = new AppRunner(store);
  const factory = new AutonomousAppFactory(store, gateway, config, runner);
  const bugEngine = new BugIntelligenceEngine(store, gateway, config);
  const github = new GitHubControlEngine(store, config);
  github.ensureCentralRepoStructure();

  const ecosystem = new GithubEcosystemEngine(store, config);
  const botPublisher = new BotPublisherEngine(store, ecosystem, config);
  const agentRegistry = new AgentRegistryService(store, config);
  for (const ws of store.listWorkspaces()) {
    agentRegistry.syncWorkspaceFromDisk(ws.id);
  }
  const globalIntel = new GlobalIntelligenceEngine(
    store,
    gateway,
    factory,
    agentRegistry,
    config,
  );
  const deployManager = new DeployManagerEngine(store, runner, config);
  const dailyEngineering = new DailyEngineeringEngine(
    store,
    gateway,
    ecosystem,
    config,
  );
  const scheduler = new DailyAutonomousScheduler(
    store,
    gateway,
    factory,
    bugEngine,
    config,
  );
  scheduler.attachDailyEngineering(dailyEngineering);
  scheduler.attachGlobalIntelligence(globalIntel);
  // Opt-in only (VYNTHERYX_SCHEDULER=1): default off in tests/local dev so
  // GitHub Actions and a 24/7 host never double-run jobs.
  if (!options.disableScheduler && config.scheduler.enabled) {
    scheduler.start();
  }
  const growth = new GrowthEngine(store, gateway, config);
  const stateVault = new OperatorStateVault({
    store,
    githubToken: config.githubToken,
    apiToken: config.apiToken,
    enabled: config.stateVaultEnabled,
    repoFullName: () => {
      const wsId = store.listWorkspaces()[0]?.id;
      return wsId ? ecosystem.getMainRepoFullName(wsId) : null;
    },
    secrets: Object.values(config.envProviders).filter(
      (v): v is string => typeof v === 'string' && v.length >= 8,
    ),
  });

  const failureAlerter = new FailureAlerter(config.alertWebhookUrl);
  return {
    config,
    store,
    vault,
    gateway,
    embeddings,
    tools,
    cognitive,
    thinkspaceAI,
    orchestrator,
    runner,
    factory,
    bugEngine,
    github,
    ecosystem,
    botPublisher,
    agentRegistry,
    globalIntel,
    deployManager,
    dailyEngineering,
    scheduler,
    growth,
    stateVault,
    failureAlerter,
    close: () => {
      scheduler.stop();
      runner.stopAll();
      db.close();
    },
  };
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<{ app: FastifyInstance; runtime: VyntheryxRuntime }> {
  const runtime = createRuntime(options);
  // Restore encrypted operator state before serving: a free-host restart
  // wipes SQLite, the GitHub-issue vault is the durable copy. Bounded so
  // a GitHub outage cannot hang startup; failure is reported in status.
  await Promise.race([
    runtime.stateVault.hydrate(),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);
  const app = Fastify({
    // Structured JSON logging is ours (observability.ts): one line per
    // request with route template + request id, never query/IP/auth.
    logger: false,
    trustProxy: runtime.config.trustProxy,
    bodyLimit: 1024 * 1024, // 1 MiB JSON cap; larger payloads -> 413
    genReqId: (req) =>
      sanitizeRequestId(req.headers['x-request-id']) ??
      sanitizeRequestId(req.headers['x-correlation-id']) ??
      newRequestId(),
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    reply.header('x-correlation-id', req.id);
  });
  // Response compression (#69): gzip large JSON bodies only; SSE,
  // static streams and small payloads pass through untouched.
  app.addHook('onSend', async (req, reply, payload) => {
    if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload;
    const bytes = Buffer.isBuffer(payload) ? payload.length : Buffer.byteLength(payload);
    if (
      !shouldGzip({
        acceptEncoding: req.headers['accept-encoding'],
        contentType: String(reply.getHeader('content-type') ?? ''),
        payloadBytes: bytes,
        alreadyEncoded: Boolean(reply.getHeader('content-encoding')),
        method: req.method,
      })
    ) {
      return payload;
    }
    reply.header('Content-Encoding', 'gzip');
    reply.header('Vary', 'Accept-Encoding');
    reply.removeHeader('Content-Length');
    return gzipSync(payload);
  });
  if (runtime.config.isProduction && !runtime.config.apiToken) {
    logEvent('error', 'api_token_missing_in_production', {
      detail:
        'API fails closed (401 for every non-public /api/v1/* route) until ' +
        'VYNTHERYX_API_TOKEN is set in the host environment.',
    });
  }

  // Real route-latency telemetry for the performance agent (route
  // template only — no raw URLs/query strings are ever stored).
  app.addHook('onResponse', async (req, reply) => {
    logEvent(reply.statusCode >= 500 ? 'error' : 'info', 'http_request', {
      requestId: req.id,
      method: req.method,
      route: req.routeOptions?.url ?? req.url.split('?')[0],
      status: reply.statusCode,
      elapsedMs: Math.round(reply.elapsedTime),
    });
    recordRouteLatency({
      route: req.routeOptions?.url ?? req.url.split('?')[0],
      method: req.method,
      status: reply.statusCode,
      elapsedMs: reply.elapsedTime,
    }, runtime.config.reportsDir);
  });

  const corsOrigins = new Set(runtime.config.corsOrigins);
  await app.register(cors, {
    // Allowlist only (VYNTHERYX_CORS_ORIGINS); same-origin / non-browser
    // requests send no Origin header and are allowed through to auth.
    origin: (origin, cb) => {
      if (!origin || corsOrigins.has(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // Public read-only view: visitors can see health, workspaces, metrics,
  // agents and overviews. Every write/control route and every sensitive
  // GET (providers, memory, settings, files, cognitive, thinkspaces,
  // orchestrations, GitHub status) still requires the operator token.
  const publicGetPaths = new Set([
    '/api/v1/health',
    '/api/v1/workspaces',
    '/api/v1/agents',
    '/api/v1/agents/registry',
    '/api/v1/tools',
    '/api/v1/ecosystem/overview',
    '/api/v1/global/overview',
    '/api/v1/growth/overview',
    '/api/v1/deployment/overview',
    '/api/v1/scheduler/overview',
    '/api/v1/advanced/status',
    // Scouted issues are public GitHub issues; solver proposals are
    // stripped for non-operators in the route itself.
    '/api/v1/advanced/scout',
    '/api/v1/bugs/summary',
  ]);
  const isPublicReadOnly = (method: string, pathname: string) =>
    method === 'GET' &&
    (publicGetPaths.has(pathname) ||
      /^\/api\/v1\/workspaces\/[^/]+\/metrics$/.test(pathname));

  // Signed expiring stateless operator sessions (never the raw token
  // in a cookie; 30-day life, survives refresh/browser/host restart;
  // logout revokes in-process + clears cookie) + per-IP rate limits.
  const operatorSessions = new OperatorSessionStore();
  const authFailureLimiter = new RateLimiter(10, 15 * 60 * 1000);
  const apiWriteLimiter = new RateLimiter(240, 60 * 1000);
  const apiReadLimiter = new RateLimiter(1200, 60 * 1000);
  app.addHook('onRequest', async (req, reply) => {
    const ratePath = canonicalPathname(req.url) ?? '/api/v1/__malformed__';
    if (ratePath.startsWith('/api/v1/')) {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const limiter = ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
        ? apiReadLimiter
        : apiWriteLimiter;
      const retryAfter = limiter.hit(ip);
      if (retryAfter > 0) {
        reply.header('Retry-After', String(retryAfter));
        return reply.code(429).send({ code: 'RATE_LIMITED', error: 'Too many requests; retry later.' });
      }
    }
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    // HSTS on any HTTPS transport, not only NODE_ENV=production: a
    // mis-set NODE_ENV on the host must not silently drop it.
    const secureTransport =
      runtime.config.isProduction ||
      req.protocol === 'https' ||
      req.headers['x-forwarded-proto'] === 'https';
    if (secureTransport) {
      reply.header(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    const pathname = canonicalPathname(req.url);
    if (pathname === null) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error: 'Malformed request path',
      });
    }
    if (!pathname.startsWith('/api/v1/')) return;
    // Session endpoints validate/clear the token themselves.
    if (pathname === '/api/v1/auth/session') return;
    if (isPublicReadOnly(req.method, pathname)) return;
    if (req.method === 'OPTIONS') return;

    const { apiToken } = runtime.config;
    if (apiToken) {
      const header = req.headers.authorization || '';
      const bearer = header.startsWith('Bearer ')
        ? header.slice('Bearer '.length)
        : '';
      const cookie = parseCookie(req.headers.cookie, OPERATOR_COOKIE);
      // Cookie auth on writes also needs the custom header (CSRF guard;
      // SameSite=Strict is the first line, this is the second).
      const cookieOk =
        cookie !== '' &&
        (req.method === 'GET' ||
          req.headers['x-vyntheryx-operator'] === '1');
      const ok =
        tokenMatches(bearer, apiToken) ||
        (cookieOk && operatorSessions.verify(cookie, apiToken));
      if (!ok) {
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          error: 'Missing or invalid API token',
        });
      }
      return;
    }

    if (runtime.config.trustProxy) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', error: 'VYNTHERYX_API_TOKEN is required when proxy trust is enabled' });
    }
    if (runtime.config.isProduction) {
      // Fail closed in production even for loopback/proxy-local requests:
      // behind Render/a reverse proxy every request can look local.
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error:
          'VYNTHERYX_API_TOKEN is not configured; production API access is disabled until it is set',
      });
    }

    const remote = req.ip || req.socket.remoteAddress || '';
    const isLoopback =
      remote === '127.0.0.1' ||
      remote === '::1' ||
      remote === '::ffff:127.0.0.1';
    if (!isLoopback) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error:
          'VYNTHERYX_API_TOKEN is not configured; API access is restricted to loopback',
      });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ValidationError) {
      return reply.code(400).send({
        code: err.code,
        error: redactSecrets(err.message),
      });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        error: 'Validation failed',
        details: err.issues,
      });
    }
    if (err instanceof ProviderNotConfiguredError) {
      return reply.code(err.statusCode).send({
        code: err.code,
        error: redactSecrets(err.message),
      });
    }
    if (err instanceof ProviderExecutionError) {
      return reply.code(err.statusCode).send({
        code: err.code,
        error: redactSecrets(err.message),
      });
    }
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      logEvent('error', 'http_5xx', {
        requestId: req.id,
        method: req.method,
        route: req.routeOptions?.url ?? req.url.split('?')[0],
        status: statusCode,
        error: err instanceof Error ? err.message : String(err),
      });
      void runtime.failureAlerter.notify(
        'http_5xx',
        `${req.method} ${req.routeOptions?.url ?? 'unknown route'} -> ${statusCode}`,
        err instanceof Error ? err.message : String(err),
      );
    }
    return reply.code(statusCode).send({
      code:
        (err as { code?: string }).code === 'TOKEN_BUDGET_EXCEEDED'
          ? 'TOKEN_BUDGET_EXCEEDED'
          : 'INTERNAL_ERROR',
      requestId: req.id,
      error: redactSecrets(
        err instanceof Error ? err.message : String(err),
        [runtime.config.githubToken, runtime.config.apiToken],
      ),
    });
  });

  // Operator session: exchange the token once for a signed 30-day
  // session cookie (httpOnly) so page JS can never read the token and
  // the operator unlocks once per device — refresh, browser restart
  // and host redeploy keep the session; only logout, clearing site
  // data, expiry or token rotation asks again. Failed logins are
  // rate-limited per IP so the token cannot be brute-forced.
  app.post('/api/v1/auth/session', async (req, reply) => {
    const { apiToken, isProduction } = runtime.config;
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    const retryAfter = authFailureLimiter.retryAfter(clientKey);
    if (retryAfter > 0) {
      reply.header('Retry-After', String(retryAfter));
      return reply.code(429).send({
        code: 'RATE_LIMITED',
        error: 'Too many failed login attempts; retry later.',
      });
    }
    const presented = String(
      (req.body as { token?: unknown } | null)?.token ?? '',
    ).trim();
    if (apiToken && !tokenMatches(presented, apiToken)) {
      authFailureLimiter.hit(clientKey);
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error: 'Missing or invalid API token',
      });
    }
    if (!apiToken && (isProduction || runtime.config.trustProxy)) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error:
          'VYNTHERYX_API_TOKEN is not configured; production API access is disabled until it is set',
      });
    }
    authFailureLimiter.reset(clientKey);
    const cookieValue = operatorSessions.create(apiToken || 'dev-loopback');
    const secure = isProduction || req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${OPERATOR_COOKIE}=${encodeURIComponent(cookieValue)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; Expires=${new Date(Date.now() + SESSION_TTL_MS).toUTCString()}${secure ? '; Secure' : ''}`,
    );
    return { operator: true };
  });
  app.delete('/api/v1/auth/session', async (req, reply) => {
    // Revoke server-side, not just clear the cookie: a copied cookie
    // stops working the moment the operator logs out.
    operatorSessions.revoke(parseCookie(req.headers.cookie, OPERATOR_COOKIE));
    const secure = runtime.config.isProduction || req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${OPERATOR_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure ? '; Secure' : ''}`,
    );
    return { operator: false };
  });

  registerHealthRoutes(app, runtime);
  registerProviderRoutes(app, runtime);
  registerWorkspaceRoutes(app, runtime);
  registerCognitiveRoutes(app, runtime);
  registerMemoryRoutes(app, runtime);
  registerThinkSpaceRoutes(app, runtime);
  registerAgentRoutes(app, runtime);
  registerOrchestrationRoutes(app, runtime);
  registerApplicationRoutes(app, runtime);
  registerBugRoutes(app, runtime);
  registerGithubRoutes(app, runtime);
  registerEcosystemRoutes(app, runtime);
  registerGlobalRoutes(app, runtime);
  registerDeploymentRoutes(app, runtime);
  registerSchedulerRoutes(app, runtime);
  registerGrowthRoutes(app, runtime);
  registerAdvancedRoutes(app, runtime);

  if (fs.existsSync(runtime.config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: runtime.config.webDistDir,
      prefix: '/',
      // Custom per-path policy below; disable the plugin default header.
      cacheControl: false,
      setHeaders: (reply, pathname) => {
        reply.setHeader('Cache-Control', cacheControlForStaticPath(pathname));
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if ((canonicalPathname(req.url) ?? '').startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    runtime.close();
  });

  return { app, runtime };
}
