import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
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
import { registerPublicUserRoutes } from './routes/public-users.js';
import { registerProviderRoutes } from './routes/providers.js';
import { registerSchedulerRoutes } from './routes/scheduler.js';
import { registerThinkSpaceRoutes } from './routes/thinkspaces.js';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import {
  OPERATOR_SESSION_TTL_MS as SESSION_TTL_MS,
  OperatorSessionStore,
  RateLimiter,
  roleAtLeast,
  type SessionIdentity,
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
  auditLog,
  capOverviewPayload,
  etagFor,
  evaluateSlos,
  logEvent,
  metricsRegistry,
  newRequestId,
  newSpanId,
  newTraceId,
  parseTraceparent,
  sanitizeRequestId,
  shouldGzip,
  SLO_DEFINITIONS,
  spanBuffer,
} from './observability.js';
import { readSweepHistory } from './engine/sweep-history.js';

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

function apiPathForAudit(url: string): string { return (canonicalPathname(url) ?? '/').slice(0, 160); }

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
  let hydrateTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      runtime.stateVault.hydrate(),
      new Promise((resolve) => { hydrateTimer = setTimeout(resolve, 8000); }),
    ]);
  } finally {
    if (hydrateTimer) clearTimeout(hydrateTimer);
  }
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
  const traceByRequest = new WeakMap<object, { traceId: string; spanId: string; parentSpanId?: string; startMs: number }>();
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    reply.header('x-correlation-id', req.id);
    // W3C trace context (#82): honour a valid inbound traceparent,
    // always emit ours so callers/collectors can join the trace.
    const inbound = parseTraceparent(req.headers.traceparent);
    const trace = {
      traceId: inbound?.traceId ?? newTraceId(),
      spanId: newSpanId(),
      parentSpanId: inbound?.parentSpanId,
      startMs: Date.now(),
    };
    traceByRequest.set(req, trace);
    reply.header('traceparent', `00-${trace.traceId}-${trace.spanId}-01`);
  });
  // Response compression (#69): gzip large JSON bodies only; SSE,
  // static streams and small payloads pass through untouched.
  // Overview size guard (#67): cap embedded arrays on every overview
  // route uniformly (?limit&offset paginate them; meta names totals).
  app.addHook('preSerialization', async (req, _reply, payload) => {
    const pathname = canonicalPathname(req.url) ?? '';
    if (req.method === 'GET' && pathname.endsWith('/overview')) {
      return capOverviewPayload(payload, req.query as Record<string, unknown>);
    }
    return payload;
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload;
    // ETag revalidation for API GETs (#68): private/no-cache so shared
    // caches never store operator data; 304 only on exact match.
    const apiPath = canonicalPathname(req.url) ?? '';
    if (req.method === 'GET' && apiPath.startsWith('/api/v1/') && reply.statusCode === 200) {
      const etag = etagFor(payload);
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'private, no-cache');
      if (req.headers['if-none-match'] === etag) {
        reply.code(304);
        reply.removeHeader('Content-Length');
        reply.removeHeader('Content-Type');
        return '';
      }
    }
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
    metricsRegistry.recordHttp({
      method: req.method,
      route: req.routeOptions?.url ?? 'unmatched',
      status: reply.statusCode,
      elapsedMs: reply.elapsedTime,
    });
    const trace = traceByRequest.get(req);
    if (trace) {
      spanBuffer.record({
        traceId: trace.traceId, spanId: trace.spanId, parentSpanId: trace.parentSpanId,
        name: `${req.method} ${req.routeOptions?.url ?? 'unmatched'}`,
        startMs: trace.startMs, durationMs: reply.elapsedTime, status: reply.statusCode,
      });
    }
    const identity = (req as { operatorIdentity?: SessionIdentity }).operatorIdentity;
    if (identity && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      auditLog.record({ event: 'operator_write', account: identity.account, role: identity.role, method: req.method, route: req.routeOptions?.url ?? apiPathForAudit(req.url), status: reply.statusCode });
    }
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
  // Route patterns for unknown-API 404 (auth must not mask routing).
  const knownApiRoutes: Array<{ method: string; segments: string[] }> = [];
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      knownApiRoutes.push({ method, segments: route.url.split('/').filter(Boolean) });
    }
  });
  const isKnownApiRoute = (method: string, pathname: string): boolean => {
    const parts = pathname.split('/').filter(Boolean);
    return knownApiRoutes.some(
      (r) =>
        (r.method === method || (method === 'HEAD' && r.method === 'GET')) &&
        r.segments.length === parts.length &&
        r.segments.every((seg, i) => seg.startsWith(':') || seg === '*' || seg === parts[i]),
    );
  };
  const authFailureLimiter = new RateLimiter(10, 15 * 60 * 1000);
  const apiWriteLimiter = new RateLimiter(240, 60 * 1000);
  const apiReadLimiter = new RateLimiter(1200, 60 * 1000);
  app.addHook('onRequest', async (req, reply) => {
    const ratePath = canonicalPathname(req.url) ?? '/api/v1/__malformed__';
    if (ratePath.startsWith('/api/v1/') || ratePath === '/metrics') {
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
    // Unknown API route is 404, not 401: auth must not mask routing.
    if (req.method !== 'OPTIONS' && !isKnownApiRoute(req.method, pathname)) {
      return reply.code(404).send({ code: 'NOT_FOUND', error: 'API route not found' });
    }
    // Session endpoints validate/clear the token themselves.
    if (pathname === '/api/v1/auth/session' || pathname.startsWith('/api/v1/public/')) return;
    if (req.method === 'OPTIONS') return;

    const { apiToken, operatorAccounts } = runtime.config;
    // RBAC (#135/#136): primary token = admin; named accounts carry
    // viewer/operator/admin. Bearer or signed session resolves one
    // identity; role checks below are the only widening/narrowing.
    const resolveIdentity = (): SessionIdentity | null => {
      if (!apiToken && operatorAccounts.length === 0) return null;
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
      if (bearer && apiToken && tokenMatches(bearer, apiToken)) {
        return { account: 'operator', role: 'admin' };
      }
      if (bearer) {
        const acct = operatorAccounts.find((a) => tokenMatches(bearer, a.token));
        if (acct) return { account: acct.name, role: acct.role };
      }
      if (cookieOk) {
        return operatorSessions.verifyIdentity(cookie, apiToken, operatorAccounts);
      }
      return null;
    };
    if (isPublicReadOnly(req.method, pathname)) {
      // Public reads stay public, but a presented operator credential
      // still resolves identity (VY-014) so route-local checks can use
      // req.operatorIdentity/roleAtLeast — named operator/admin
      // accounts included — instead of primary-token-only re-checks.
      const identity = resolveIdentity();
      if (identity) {
        (req as { operatorIdentity?: SessionIdentity }).operatorIdentity = identity;
      }
      return;
    }

    if (apiToken || operatorAccounts.length > 0) {
      const identity = resolveIdentity();
      if (!identity) {
        auditLog.record({ event: 'auth_rejected', account: 'unknown', role: 'none', method: req.method, route: pathname, status: 401 });
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          error: 'Missing or invalid API token',
        });
      }
      (req as { operatorIdentity?: SessionIdentity }).operatorIdentity = identity;
      const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      const adminOnly =
        pathname.startsWith('/api/v1/admin/') ||
        (isWrite && (pathname === '/api/v1/providers' || pathname.startsWith('/api/v1/providers/')));
      if (adminOnly && !roleAtLeast(identity.role, 'admin')) {
        auditLog.record({ event: 'auth_forbidden', account: identity.account, role: identity.role, method: req.method, route: pathname, status: 403 });
        return reply.code(403).send({ code: 'FORBIDDEN', error: 'Admin role required for this route' });
      }
      if (isWrite && !roleAtLeast(identity.role, 'operator')) {
        auditLog.record({ event: 'auth_forbidden', account: identity.account, role: identity.role, method: req.method, route: pathname, status: 403 });
        return reply.code(403).send({ code: 'FORBIDDEN', error: 'Viewer role is read-only' });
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
        details: err.issues.map((i) => ({
          code: i.code,
          path: i.path,
          message: redactSecrets(i.message),
        })),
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
    const accounts = runtime.config.operatorAccounts;
    const matchedAccount = accounts.find((a) => tokenMatches(presented, a.token));
    const isPrimary = Boolean(apiToken) && tokenMatches(presented, apiToken);
    if ((apiToken || accounts.length > 0) && !isPrimary && !matchedAccount) {
      authFailureLimiter.hit(clientKey);
      auditLog.record({ event: 'login_failed', account: 'unknown', role: 'none', method: 'POST', route: '/api/v1/auth/session', status: 401 });
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error: 'Missing or invalid API token',
      });
    }
    if (!apiToken && accounts.length === 0 && (isProduction || runtime.config.trustProxy)) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        error:
          'VYNTHERYX_API_TOKEN is not configured; production API access is disabled until it is set',
      });
    }
    authFailureLimiter.reset(clientKey);
    const identity: SessionIdentity = matchedAccount && !isPrimary
      ? { account: matchedAccount.name, role: matchedAccount.role }
      : { account: 'operator', role: 'admin' };
    auditLog.record({ event: 'login', account: identity.account, role: identity.role, method: 'POST', route: '/api/v1/auth/session', status: 200 });
    const cookieValue = matchedAccount && !isPrimary
      ? operatorSessions.createFor(matchedAccount.name, matchedAccount.role, matchedAccount.token)
      : operatorSessions.create(apiToken || 'dev-loopback');
    const secure = isProduction || req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${OPERATOR_COOKIE}=${encodeURIComponent(cookieValue)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; Expires=${new Date(Date.now() + SESSION_TTL_MS).toUTCString()}${secure ? '; Secure' : ''}`,
    );
    return { operator: true, account: identity.account, role: identity.role };
  });
  app.delete('/api/v1/auth/session', async (req, reply) => {
    // Revoke server-side, not just clear the cookie: a copied cookie
    // stops working the moment the operator logs out.
    operatorSessions.revoke(parseCookie(req.headers.cookie, OPERATOR_COOKIE), {
      primaryToken: runtime.config.apiToken,
      accounts: runtime.config.operatorAccounts,
    });
    auditLog.record({ event: 'logout', account: 'operator', role: 'unknown', method: 'DELETE', route: '/api/v1/auth/session', status: 200 });
    const secure = runtime.config.isProduction || req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    reply.header(
      'Set-Cookie',
      `${OPERATOR_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure ? '; Secure' : ''}`,
    );
    return { operator: false };
  });

  // Prometheus scrape (#81): public-safe aggregates only — route
  // templates, method, status class, uptime, memory, agent count.
  // No secrets, IPs, queries, account names or per-user labels.
  app.get('/metrics', async (_req, reply) => {
    reply.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    let agents = 0;
    try { agents = runtime.store.listAgents(runtime.store.listWorkspaces()[0]?.id ?? '').length; } catch { agents = 0; }
    return metricsRegistry.renderPrometheus({ agents_registered: agents, scheduler_enabled: runtime.config.scheduler.enabled ? 1 : 0 });
  });
  // Operator-only observability detail (#82/#83/#84).
  app.get('/api/v1/admin/slo', async () => {
    const snap = metricsRegistry.snapshot();
    const sweeps = readSweepHistory(runtime.config.reportsDir);
    const latest = sweeps[sweeps.length - 1];
    return {
      definitions: SLO_DEFINITIONS,
      evaluation: evaluateSlos({
        httpTotal: snap.total, httpErrors: snap.errors,
        sweepOk: latest ? latest.agents.filter((a) => a.ok).length : null,
        sweepTotal: latest ? latest.agents.length : null,
      }),
    };
  });
  app.get('/api/v1/admin/traces', async (req) => {
    const limit = Number((req.query as { limit?: string }).limit) || 100;
    return { spans: spanBuffer.list(limit), otlpConfigured: Boolean(runtime.config.otlpEndpoint), note: 'In-memory ring (500 spans); set VYNTHERYX_OTLP_ENDPOINT for a collector — export is opt-in, spans are never sent by default.' };
  });
  app.get('/api/v1/admin/audit', async (req) => {
    const limit = Number((req.query as { limit?: string }).limit) || 100;
    return { entries: auditLog.list(limit), note: 'Bounded in-memory ring (500); route/role/status only, no bodies/tokens/IPs.' };
  });

  registerHealthRoutes(app, runtime);
  registerPublicUserRoutes(app, runtime);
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
    // Search engines fetch these first and are strict about type/HEAD.
    // Serve them explicitly (not via static/SPA fallback) so Googlebot
    // always gets 200 + application/xml / text/plain, never index.html.
    for (const seoFile of [
      { route: '/sitemap.xml', file: 'sitemap.xml', type: 'application/xml; charset=utf-8' },
      { route: '/robots.txt', file: 'robots.txt', type: 'text/plain; charset=utf-8' },
    ]) {
      app.route({
        method: ['GET', 'HEAD'],
        url: seoFile.route,
        handler: async (req, reply) => {
          const body = await fs.promises.readFile(
            path.join(runtime.config.webDistDir, seoFile.file),
          );
          reply
            .header('Content-Type', seoFile.type)
            .header('Content-Length', String(body.length))
            .header('Cache-Control', 'public, max-age=3600');
          return reply.send(req.method === 'HEAD' ? '' : body);
        },
      });
    }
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
      const pathname = canonicalPathname(req.url) ?? '';
      if (pathname.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      // Clean URLs serve their real static page; unknown paths are a
      // real 404, not a soft-404 duplicate of the homepage (SEO).
      const cleanPage = pathname.replace(/^\//, '').replace(/\/$/, '');
      const staticPages = [
        'about', 'agents', 'architecture', 'creator', 'evidence-gate',
        'faq', 'features', 'issue-scout', 'limits', 'use-cases',
      ];
      reply.header('Cache-Control', 'no-cache');
      if (staticPages.includes(cleanPage)) {
        return reply.sendFile(`${cleanPage}.html`);
      }
      if (pathname === '/' || pathname === '') {
        return reply.sendFile('index.html');
      }
      return reply
        .code(404)
        .header('Content-Type', 'text/html; charset=utf-8')
        .send('<!doctype html><title>404 — VYNTHERYX</title><h1>404</h1><p>Page not found. <a href="/">VYNTHERYX home</a></p>');
    });
  }

  app.addHook('onClose', async () => {
    runtime.close();
  });

  return { app, runtime };
}
