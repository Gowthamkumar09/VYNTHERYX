import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import type { ProviderType } from '@vyntrix/shared';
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
import { VyntrixStore } from './db/repositories.js';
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
import { SecretVault } from './security/vault.js';
import { ToolRegistry } from './tools/registry.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

export interface VyntrixRuntime {
  config: AppConfig;
  store: VyntrixStore;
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

export interface BuildAppOptions {
  configOverrides?: Partial<AppConfig>;
  customAdapters?: Partial<Record<ProviderType, ProviderAdapter>>;
  masterKeyBuffer?: Buffer;
  disableScheduler?: boolean;
}

export function createRuntime(options: BuildAppOptions = {}): VyntrixRuntime {
  const config = loadConfig(options.configOverrides);
  const db = openDatabase(config.dbPath);
  const vault = new SecretVault(options.masterKeyBuffer ?? config.keyPath);
  const store = new VyntrixStore(db, vault);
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
  if (!options.disableScheduler) {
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
): Promise<{ app: FastifyInstance; runtime: VyntrixRuntime }> {
  const runtime = createRuntime(options);
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  app.setErrorHandler((err, _req, reply) => {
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
        error: err.message,
      });
    }
    if (err instanceof ProviderExecutionError) {
      return reply.code(err.statusCode).send({
        code: err.code,
        error: err.message,
      });
    }
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    return reply.code(statusCode).send({
      code: 'INTERNAL_ERROR',
      error: err instanceof Error ? err.message : String(err),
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

  if (fs.existsSync(runtime.config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: runtime.config.webDistDir,
      prefix: '/',
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    runtime.close();
  });

  return { app, runtime };
}
