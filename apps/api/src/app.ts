import crypto from 'node:crypto';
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
import { AppRunner } from './engine/app-runner.js';
import { BotPublisherEngine } from './engine/bot-publisher.js';
import { BugIntelligenceEngine } from './engine/bug-repair.js';
import { CognitiveEngine } from './engine/cognitive-engine.js';
import { DailyEngineeringEngine } from './engine/daily-engineering.js';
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
import { redactSecrets, ValidationError } from './security/validation.js';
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
  const app = Fastify({
    logger: false,
    trustProxy: runtime.config.trustProxy,
  });
  if (runtime.config.isProduction && !runtime.config.apiToken) {
    console.error(
      '[security] NODE_ENV=production but VYNTHERYX_API_TOKEN is not set: ' +
        'the API fails closed (401 for every non-public /api/v1/* route) ' +
        'until you set VYNTHERYX_API_TOKEN in the ' +
        'host environment. Invent a long random value; never commit it.',
    );
  }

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
  ]);
  const isPublicReadOnly = (method: string, pathname: string) =>
    method === 'GET' &&
    (publicGetPaths.has(pathname) ||
      /^\/api\/v1\/workspaces\/[^/]+\/metrics$/.test(pathname));

  app.addHook('onRequest', async (req, reply) => {
    const pathname = req.url.split('?')[0];
    if (!pathname.startsWith('/api/v1/')) return;
    if (isPublicReadOnly(req.method, pathname)) return;
    if (req.method === 'OPTIONS') return;

    const { apiToken } = runtime.config;
    if (apiToken) {
      const header = req.headers.authorization || '';
      const presented = header.startsWith('Bearer ')
        ? header.slice('Bearer '.length)
        : '';
      const expected = Buffer.from(apiToken);
      const actual = Buffer.from(presented);
      const ok =
        actual.length === expected.length &&
        crypto.timingSafeEqual(actual, expected);
      if (!ok) {
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          error: 'Missing or invalid API token',
        });
      }
      return;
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

  app.setErrorHandler((err, _req, reply) => {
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
    return reply.code(statusCode).send({
      code: 'INTERNAL_ERROR',
      error: redactSecrets(
        err instanceof Error ? err.message : String(err),
        [runtime.config.githubToken, runtime.config.apiToken],
      ),
    });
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
      if (req.url.startsWith('/api/')) {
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
