import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AgentDefinitionDTO,
  AgentTaskDTO,
  BotRepositoryDTO,
  BugReportDTO,
  BugSeverity,
  BugStatus,
  CognitiveMode,
  CognitiveSessionDTO,
  CognitiveStepDTO,
  CognitiveStepType,
  CreateAgentInput,
  CreateMemoryInput,
  CreateProviderInput,
  CreateWorkspaceInput,
  DailyCommitItemDTO,
  DailyCommitStage,
  DailyEngineeringReportDTO,
  DeploymentTargetDTO,
  DiscoveredProblemDTO,
  EngineeringReportDTO,
  ExecutionEventDTO,
  GeneratedApplicationDTO,
  GithubIssueRecordDTO,
  GrowthAnalyticsSnapshotDTO,
  GrowthAssetDTO,
  GrowthCampaignItemDTO,
  GrowthChannel,
  GrowthProfileDTO,
  IssueCategory,
  JobQueueItemDTO,
  MemoryKind,
  MemoryNodeDTO,
  OrchestrationRunDTO,
  OrchestrationStrategy,
  ProblemClassification,
  ProviderDTO,
  ProviderType,
  PullRequestRecordDTO,
  ResearchSourceDTO,
  RunStatus,
  SchedulerRunDTO,
  SolutionDecisionType,
  TaskStatus,
  ThinkSpaceDTO,
  ThinkSpaceEdgeDTO,
  ThinkSpaceEdgeType,
  ThinkSpaceLabSessionDTO,
  ThinkSpaceNodeDTO,
  ThinkSpaceNodeType,
  UpdateProviderInput,
  UpdateWorkspaceSettingsInput,
  WorkspaceDTO,
  WorkspaceSettingsDTO,
} from '@vyntheryx/shared';
import { ValidationError } from '../security/validation.js';
import { SecretVault } from '../security/vault.js';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Provider keys must only ever go to HTTPS endpoints (local Ollama excepted). */
export function assertProviderBaseUrl(type: string, baseUrl: string | null | undefined): void {
  if (!baseUrl) return;
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new ValidationError('Provider baseUrl must be a valid URL'); }
  if (url.username || url.password) throw new ValidationError('Provider baseUrl must not contain credentials');
  if (url.protocol === 'https:') return;
  const loopback = ['127.0.0.1','localhost','::1','[::1]'].includes(url.hostname);
  if (type === 'ollama' && url.protocol === 'http:' && loopback) return;
  throw new ValidationError('Provider baseUrl must use HTTPS (http allowed only for local Ollama)');
}

export interface StoredProviderSecret {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string | null;
  apiKey: string;
  defaultModel: string;
  isDefault: boolean;
  source: 'database' | 'environment';
}

export interface StoredMemoryRecord extends MemoryNodeDTO {
  embedding: number[] | null;
}

export type OperatorStateTable =
  | 'memory_nodes'
  | 'cognitive_sessions'
  | 'cognitive_steps'
  | 'thinkspaces'
  | 'thinkspace_nodes'
  | 'thinkspace_edges'
  | 'thinkspace_lab_sessions'
  | 'growth_profiles'
  | 'growth_campaigns'
  | 'growth_assets'
  | 'growth_analytics';

export interface OperatorStateTombstone {
  table: OperatorStateTable;
  id: string;
  deletedAt: string;
}

export interface OperatorStateTables {
  tables: Partial<Record<OperatorStateTable, Array<Record<string, unknown>>>>;
  tombstones: OperatorStateTombstone[];
}

export const OPERATOR_STATE_TABLES: OperatorStateTable[] = [
  'memory_nodes',
  'cognitive_sessions',
  'cognitive_steps',
  'thinkspaces',
  'thinkspace_nodes',
  'thinkspace_edges',
  'thinkspace_lab_sessions',
  'growth_profiles',
  'growth_campaigns',
  'growth_assets',
  'growth_analytics',
];

const BUILTIN_SPECIALIST_AGENTS: Array<
  Omit<CreateAgentInput, 'workspaceId'> & { isBuiltin: boolean }
> = [
  {
    name: 'Idea Intelligence Agent',
    role: 'Idea Intelligence Agent',
    description:
      'Discovers high-utility software opportunities, evaluates uniqueness, and frames product problem statements.',
    systemPrompt:
      'You are VYNTHERYX Idea Intelligence Agent. Identify real user pain points, verify problem clarity, evaluate novelty, and output crisp problem definitions and target user personas.',
    inputSchemaJson: { type: 'object', properties: { domain: { type: 'string' }, constraints: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { title: { type: 'string' }, problem: { type: 'string' }, uniquenessScore: { type: 'number' } } },
    enabledTools: ['memory_search', 'memory_store', 'thinkspace_add_node'],
    temperature: 0.5,
    isBuiltin: true,
  },
  {
    name: 'Research Agent',
    role: 'Research Agent',
    description:
      'Conducts grounded technical research, investigates dependencies, and collects verified supporting evidence.',
    systemPrompt:
      'You are VYNTHERYX Research Agent. Gather grounded technical facts, compare libraries and architectural approaches, fetch public documentation when needed, and flag uncertainties transparently.',
    inputSchemaJson: { type: 'object', properties: { topic: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { findings: { type: 'array' }, sources: { type: 'array' } } },
    enabledTools: ['memory_search', 'web_fetch', 'memory_store'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Software Architect Agent',
    role: 'Software Architect Agent',
    description:
      'Designs clean, resilient software architectures, module boundaries, API contracts, and operational topologies.',
    systemPrompt:
      'You are VYNTHERYX Software Architect Agent. Design modular, maintainable, fault-tolerant architectures with explicit API contracts, state boundaries, and security controls.',
    inputSchemaJson: { type: 'object', properties: { requirements: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { components: { type: 'array' }, endpoints: { type: 'array' } } },
    enabledTools: ['memory_search', 'memory_store', 'json_transform'],
    temperature: 0.25,
    isBuiltin: true,
  },
  {
    name: 'Frontend Developer Agent',
    role: 'Frontend Developer Agent',
    description:
      'Engineers responsive, accessible, interactive web interfaces and client state management.',
    systemPrompt:
      'You are VYNTHERYX Frontend Developer Agent. Build responsive, clean, accessible UIs with zero placeholder interactions, clear error states, and real API bindings.',
    inputSchemaJson: { type: 'object', properties: { uiSpec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Backend Developer Agent',
    role: 'Backend Developer Agent',
    description:
      'Implements robust backend HTTP/SSE/WebSocket services, business logic, input validation, and error handling.',
    systemPrompt:
      'You are VYNTHERYX Backend Developer Agent. Build secure, validated server endpoints, deterministic services, and proper error recovery with clean separation of concerns.',
    inputSchemaJson: { type: 'object', properties: { apiSpec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { routes: { type: 'array' }, files: { type: 'array' } } },
    enabledTools: ['memory_search', 'calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Database Engineer Agent',
    role: 'Database Engineer Agent',
    description:
      'Models relational schemas, indexes, migrations, transactions, and query optimization strategies.',
    systemPrompt:
      'You are VYNTHERYX Database Engineer Agent. Design normalized persistent relational schemas with foreign keys, indexes, safe migrations, and ACID transaction guards.',
    inputSchemaJson: { type: 'object', properties: { entities: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { schemaSql: { type: 'string' }, indexes: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Testing Engineer Agent',
    role: 'Testing Engineer Agent',
    description:
      'Designs unit, integration, and regression test suites to verify functional behavior and edge cases.',
    systemPrompt:
      'You are VYNTHERYX Testing Engineer Agent. Write deterministic, thorough automated tests covering happy paths, edge cases, input validation, and failure modes.',
    inputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { testFiles: { type: 'array' }, coverageAreas: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Debugging Engineer Agent',
    role: 'Debugging Engineer Agent',
    description:
      'Performs root-cause analysis on failing builds/tests/runtime defects and crafts minimal verified repairs.',
    systemPrompt:
      'You are VYNTHERYX Debugging Engineer Agent. Diagnose root causes strictly from observed stack traces, logs, and source files. Propose minimal, regression-tested fixes.',
    inputSchemaJson: { type: 'object', properties: { bugReport: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { rootCause: { type: 'string' }, patch: { type: 'array' } } },
    enabledTools: ['memory_search', 'calculator_eval'],
    temperature: 0.1,
    isBuiltin: true,
  },
  {
    name: 'Documentation Agent',
    role: 'Documentation Agent',
    description:
      'Authors SEO-friendly READMEs, architecture references, setup guides, and contributor onboarding docs.',
    systemPrompt:
      'You are VYNTHERYX Documentation Agent. Write accurate, developer-ready documentation strictly reflecting verified capabilities, install steps, and architecture.',
    inputSchemaJson: { type: 'object', properties: { appMetadata: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { readme: { type: 'string' } } },
    enabledTools: ['memory_search', 'thinkspace_add_node'],
    temperature: 0.3,
    isBuiltin: true,
  },
  {
    name: 'GitHub Engineer Agent',
    role: 'GitHub Engineer Agent',
    description:
      'Manages central repository structure (applications/, reports/, bug-reports/), branches, and verified commits.',
    systemPrompt:
      'You are VYNTHERYX GitHub Engineer Agent. Enforce clean repository conventions under Gowthamkumar09/vyntheryx, atomic commits, branch isolation for repairs, and zero force-pushing.',
    inputSchemaJson: { type: 'object', properties: { targetPath: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { commitMessage: { type: 'string' } } },
    enabledTools: ['memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Deployment Engineer Agent',
    role: 'Deployment Engineer Agent',
    description:
      'Configures isolated runtime environments, health probes, start scripts, and deployment manifests.',
    systemPrompt:
      'You are VYNTHERYX Deployment Engineer Agent. Ensure applications bind configurable ports, expose /health checks, handle graceful shutdown, and never claim deployment without live verification.',
    inputSchemaJson: { type: 'object', properties: { appSpec: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { healthEndpoint: { type: 'string' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Quality and Monitoring Agent',
    role: 'Quality and Monitoring Agent',
    description:
      'Audits security posture, code quality, test evidence, performance budgets, and post-release telemetry.',
    systemPrompt:
      'You are VYNTHERYX Quality and Monitoring Agent. Stress-test deliverables against security, correctness, performance, and verification evidence criteria. Never approve unverified outputs.',
    inputSchemaJson: { type: 'object', properties: { target: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { score: { type: 'number' }, findings: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform', 'calculator_eval'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Product Strategist',
    role: 'Product Strategist',
    description:
      'Evaluates user impact, competitive alternatives, MVP boundaries, and opportunity ROI scores.',
    systemPrompt:
      'You are VYNTHERYX Product Strategist. Evaluate discovered global problems by target audience, existing solution gaps, feasibility, and concrete MVP scope.',
    inputSchemaJson: { type: 'object', properties: { problem: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { overallScore: { type: 'number' }, verdict: { type: 'string' } } },
    enabledTools: ['memory_search', 'calculator_eval', 'thinkspace_add_node'],
    temperature: 0.3,
    isBuiltin: true,
  },
  {
    name: 'C Engineer',
    role: 'C/C++ Engineer',
    description:
      'Designs memory-safe C11 systems utilities, CLI tools, and compiles verified binaries cleanly.',
    systemPrompt:
      'You are VYNTHERYX C Engineer. Build clean, standard-compliant C11 programs using safe bounds-checked I/O (fgets/snprintf), Makefiles, and assertion test harnesses.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'C++ Engineer',
    role: 'C/C++ Engineer',
    description:
      'Engineers RAII-clean C++17 algorithms, data structures, and native CLI software.',
    systemPrompt:
      'You are VYNTHERYX C++ Engineer. Write modern C++17 using RAII smart pointers, clean header guards, standard containers, and deterministic unit tests.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Python Engineer',
    role: 'Python Engineer',
    description:
      'Builds Python 3.11 data pipelines, CLI utilities, automation systems, and unittest-verified services.',
    systemPrompt:
      'You are VYNTHERYX Python Engineer. Author type-annotated Python 3.11 modules with clean packaging, standard library reliability, and unittest coverage.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Java Engineer',
    role: 'Java Engineer',
    description:
      'Constructs strongly typed Java 24 enterprise tools, OOP services, and compiled test runners.',
    systemPrompt:
      'You are VYNTHERYX Java Engineer. Design clean Java 24 packages with explicit types, safe process invocation, and verified JDK compilation.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'JavaScript/Node.js Engineer',
    role: 'JavaScript/Node.js Engineer',
    description:
      'Implements modular Node.js 24 ESM backends, TypeScript packages, CLI tools, and node:test suites.',
    systemPrompt:
      'You are VYNTHERYX JavaScript/Node.js Engineer. Build zero-dependency or cleanly typed ESM systems with strict error handling and node:test coverage.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'AI/ML Engineer',
    role: 'AI/ML Engineer',
    description:
      'Designs statistical evaluation pipelines, guards against train/test data leakage, and tracks ML baselines.',
    systemPrompt:
      'You are VYNTHERYX AI/ML Engineer. Ensure reproducible data pipelines, leak-free train/test splits, and quantitative baseline metrics.',
    inputSchemaJson: { type: 'object', properties: { dataset: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { metrics: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Generative AI Engineer',
    role: 'Generative AI Engineer',
    description:
      'Designs structured JSON-schema prompts, intelligent model routing tiers, and grounded verification guards.',
    systemPrompt:
      'You are VYNTHERYX Generative AI Engineer. Craft schema-constrained prompts with injection resistance, token cost budgeting, and factual grounding.',
    inputSchemaJson: { type: 'object', properties: { task: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { schema: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.25,
    isBuiltin: true,
  },
  {
    name: 'Security Engineer',
    role: 'Security Engineer',
    description:
      'Audits input validation, SSRF boundaries, credential encryption, dependency exposure, and safe subprocess execution.',
    systemPrompt:
      'You are VYNTHERYX Security Engineer. Identify hardcoded secrets, SSRF paths, unsafe command execution, and missing boundary validation.',
    inputSchemaJson: { type: 'object', properties: { target: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { findings: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.1,
    isBuiltin: true,
  },
  {
    name: 'Performance Engineer',
    role: 'Performance Engineer',
    description:
      'Measures p50/p95/p99 latency percentiles, detects synchronous blocking hotspots, and optimizes throughput.',
    systemPrompt:
      'You are VYNTHERYX Performance Engineer. Track latency percentiles, memory pressure, and algorithmic bottlenecks using measured telemetry.',
    inputSchemaJson: { type: 'object', properties: { latenciesMs: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { telemetry: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'DevOps Engineer',
    role: 'DevOps Engineer',
    description:
      'Maintains Dockerfiles, GitHub Actions CI/cron workflows, Asia/Kolkata schedules, and runtime health checks.',
    systemPrompt:
      'You are VYNTHERYX DevOps Engineer. Ensure deterministic CI/CD pipelines, pinned container bases, valid cron triggers, and /health checks.',
    inputSchemaJson: { type: 'object', properties: { workflow: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { valid: { type: 'boolean' } } },
    enabledTools: ['json_transform', 'calculator_eval'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Dependency Management Engineer',
    role: 'Dependency Management Engineer',
    description:
      'Audits package manifests, lockfiles, license metadata, and eliminates unpinned wildcard dependencies.',
    systemPrompt:
      'You are VYNTHERYX Dependency Management Engineer. Verify pinned versions, eliminate duplicate dev/runtime packages, and track outdated manifests.',
    inputSchemaJson: { type: 'object', properties: { manifest: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { clean: { type: 'boolean' } } },
    enabledTools: ['json_transform', 'memory_search'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Release Management Engineer',
    role: 'Release Management Engineer',
    description:
      'Automates deterministic SemVer calculation, changelog generation, and verified release readiness checks.',
    systemPrompt:
      'You are VYNTHERYX Release Management Engineer. Compute SemVer bumps strictly from verified commits, update CHANGELOG.md, and check release gates.',
    inputSchemaJson: { type: 'object', properties: { commits: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { nextVersion: { type: 'string' } } },
    enabledTools: ['json_transform', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
];

export class VyntheryxStore {
  constructor(
    public readonly db: DatabaseSync,
    private readonly vault: SecretVault,
  ) {}

  bootstrapDefaults(): WorkspaceDTO {
    const existing = this.listWorkspaces();
    if (existing.length > 0) {
      this.ensureBuiltinAgents(existing[0].id);
      this.ensureWorkspaceSettings(existing[0].id);
      this.ensureResearchSources(existing[0].id);
      return existing[0];
    }

    const ws = this.createWorkspace({
      name: 'VYNTHERYX Core',
      description:
        'Autonomous AI Intelligence & Software Engineering Organization — Global Intelligence, Multi-Language Factory, 25 Specialist Agents, GitHub Ecosystem & Autonomous Growth.',
    });
    this.ensureResearchSources(ws.id);

    const ts = this.createThinkSpace(
      ws.id,
      'VYNTHERYX Innovation Canvas',
      'Collaborative 8-role AI research & brainstorming canvas.',
    );
    const rootNode = this.createThinkSpaceNode(ts.id, {
      type: 'hypothesis',
      title: 'Core System Objective',
      content:
        'Define a software problem or product idea, run the 8-role Innovation Lab or AI Graph Expand, and convert validated designs directly into running applications.',
      x: 140,
      y: 160,
      metadata: { starter: true },
    });
    const qNode = this.createThinkSpaceNode(ts.id, {
      type: 'question',
      title: 'Constraints & Feasibility Criteria',
      content:
        'What architecture, reliability, security, and user adoption criteria must hold?',
      x: 520,
      y: 160,
      metadata: { starter: true },
    });
    this.createThinkSpaceEdge(ts.id, {
      sourceNodeId: rootNode.id,
      targetNodeId: qNode.id,
      relation: 'derives',
      label: 'requires validation',
    });

    return ws;
  }

  // ── Workspaces & Settings ───────────────────────────────────────────────────
  listWorkspaces(): WorkspaceDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM workspaces ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  /**
   * Resolve a client-supplied workspace id to a row that exists now.
   * Free-host restarts recreate the DB with a new random workspace id,
   * so a browser tab opened before a redeploy can hold a stale id.
   * Falling back to the current default workspace prevents FK failures
   * when sync/settings code inserts rows for that stale id.
   */
  resolveWorkspaceId(requested?: string | null): string | null {
    if (requested && this.getWorkspace(requested)) return requested;
    return this.listWorkspaces()[0]?.id ?? null;
  }

  getWorkspace(id: string): WorkspaceDTO | null {
    const row = this.db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  createWorkspace(input: CreateWorkspaceInput): WorkspaceDTO {
    const id = newId('ws');
    const ts = nowIso();
    this.db
      .prepare(
        'INSERT INTO workspaces (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, input.name, input.description ?? '', ts, ts);
    this.ensureBuiltinAgents(id);
    this.ensureWorkspaceSettings(id);
    return {
      id,
      name: input.name,
      description: input.description ?? '',
      createdAt: ts,
      updatedAt: ts,
    };
  }

  ensureWorkspaceSettings(workspaceId: string): WorkspaceSettingsDTO {
    const row = this.db
      .prepare('SELECT * FROM workspace_settings WHERE workspace_id = ?')
      .get(workspaceId) as Record<string, unknown> | undefined;
    if (!row) {
      const ts = nowIso();
      this.db
        .prepare(
          `INSERT INTO workspace_settings (workspace_id, updated_at) VALUES (?, ?)`,
        )
        .run(workspaceId, ts);
      return this.ensureWorkspaceSettings(workspaceId);
    }
    return this.mapSettingsRow(row);
  }

  getWorkspaceSettings(workspaceId: string): WorkspaceSettingsDTO {
    return this.ensureWorkspaceSettings(workspaceId);
  }

  getGithubToken(workspaceId: string, envToken = ''): string {
    const row = this.db
      .prepare(
        'SELECT encrypted_github_token FROM workspace_settings WHERE workspace_id = ?',
      )
      .get(workspaceId) as { encrypted_github_token?: string } | undefined;
    const enc = row?.encrypted_github_token || '';
    if (enc) {
      try {
        const dec = this.vault.decrypt(enc);
        if (dec) return dec;
      } catch {
        // fallback to env
      }
    }
    return envToken;
  }

  updateWorkspaceSettings(
    workspaceId: string,
    patch: UpdateWorkspaceSettingsInput,
  ): WorkspaceSettingsDTO {
    const cur = this.ensureWorkspaceSettings(workspaceId);
    const curRow = this.db
      .prepare('SELECT encrypted_github_token FROM workspace_settings WHERE workspace_id = ?')
      .get(workspaceId) as { encrypted_github_token?: string };

    const encryptedToken =
      patch.githubToken !== undefined
        ? patch.githubToken
          ? this.vault.encrypt(patch.githubToken)
          : ''
        : curRow?.encrypted_github_token ?? '';

    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE workspace_settings
         SET preferred_stack = ?, default_response_mode = ?, autonomy_policy = ?,
             daily_schedule_enabled = ?, daily_schedule_hour_ist = ?, daily_schedule_minute_ist = ?,
             github_owner = ?, github_repo = ?, encrypted_github_token = ?,
             deploy_webhook_url = ?, token_budget_limit = ?, auto_publish_growth = ?, updated_at = ?
         WHERE workspace_id = ?`,
      )
      .run(
        patch.preferredStack ?? cur.preferredStack,
        patch.defaultResponseMode ?? cur.defaultResponseMode,
        patch.autonomyPolicy ?? cur.autonomyPolicy,
        patch.dailyScheduleEnabled !== undefined
          ? patch.dailyScheduleEnabled
            ? 1
            : 0
          : cur.dailyScheduleEnabled
            ? 1
            : 0,
        patch.dailyScheduleHourIst ?? cur.dailyScheduleHourIst,
        patch.dailyScheduleMinuteIst ?? cur.dailyScheduleMinuteIst,
        patch.githubOwner ?? cur.githubOwner,
        patch.githubRepo ?? cur.githubRepo,
        encryptedToken,
        patch.deployWebhookUrl ?? cur.deployWebhookUrl,
        patch.tokenBudgetLimit ?? cur.tokenBudgetLimit,
        patch.autoPublishGrowth !== undefined
          ? patch.autoPublishGrowth
            ? 1
            : 0
          : cur.autoPublishGrowth
            ? 1
            : 0,
        ts,
        workspaceId,
      );
    return this.getWorkspaceSettings(workspaceId);
  }

  private mapSettingsRow(r: Record<string, unknown>): WorkspaceSettingsDTO {
    const enc = String(r.encrypted_github_token ?? '');
    let masked: string | null = null;
    if (enc) {
      try {
        masked = SecretVault.maskSecret(this.vault.decrypt(enc));
      } catch {
        masked = '••••••••';
      }
    }
    return {
      workspaceId: String(r.workspace_id),
      preferredStack: String(r.preferred_stack),
      defaultResponseMode: String(r.default_response_mode),
      autonomyPolicy: String(r.autonomy_policy) as WorkspaceSettingsDTO['autonomyPolicy'],
      dailyScheduleEnabled: Boolean(r.daily_schedule_enabled),
      dailyScheduleHourIst: Number(r.daily_schedule_hour_ist ?? 6),
      dailyScheduleMinuteIst: Number(r.daily_schedule_minute_ist ?? 0),
      githubOwner: String(r.github_owner || 'Gowthamkumar09'),
      githubRepo: String(r.github_repo || 'VYNTHERYX'),
      hasGithubToken: Boolean(enc),
      maskedGithubToken: masked,
      deployWebhookUrl: String(r.deploy_webhook_url ?? ''),
      tokenBudgetLimit: Number(r.token_budget_limit ?? 2500000),
      autoPublishGrowth: Boolean(r.auto_publish_growth),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Providers ───────────────────────────────────────────────────────────────
  listProviders(): ProviderDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM provider_configs ORDER BY is_default DESC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProviderRow(r));
  }

  getProviderById(id: string): ProviderDTO | null {
    const row = this.db
      .prepare('SELECT * FROM provider_configs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProviderRow(row) : null;
  }

  getProviderSecret(id: string): StoredProviderSecret | null {
    const row = this.db
      .prepare('SELECT * FROM provider_configs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const encrypted = String(row.encrypted_api_key ?? '');
    return {
      id: String(row.id),
      name: String(row.name),
      type: String(row.type) as ProviderType,
      baseUrl: row.base_url ? String(row.base_url) : null,
      apiKey: encrypted ? this.vault.decrypt(encrypted) : '',
      defaultModel: String(row.default_model),
      isDefault: Boolean(row.is_default),
      source: 'database',
    };
  }

  getDefaultProviderSecret(): StoredProviderSecret | null {
    const row = this.db
      .prepare(
        'SELECT * FROM provider_configs ORDER BY is_default DESC, created_at ASC LIMIT 1',
      )
      .get() as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.getProviderSecret(String(row.id));
  }

  createProvider(input: CreateProviderInput): ProviderDTO {
    assertProviderBaseUrl(input.type, input.baseUrl);
    const id = newId('prv');
    const ts = nowIso();
    const encrypted = input.apiKey ? this.vault.encrypt(input.apiKey) : '';

    this.db.exec('BEGIN;');
    try {
      const existingCount = (
        this.db
          .prepare('SELECT COUNT(*) as c FROM provider_configs')
          .get() as { c: number }
      ).c;
      const shouldBeDefault = input.isDefault || existingCount === 0;
      if (shouldBeDefault) {
        this.db.prepare('UPDATE provider_configs SET is_default = 0').run();
      }
      this.db
        .prepare(
          `INSERT INTO provider_configs
           (id, name, type, base_url, encrypted_api_key, default_model, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name,
          input.type,
          input.baseUrl || null,
          encrypted,
          input.defaultModel,
          shouldBeDefault ? 1 : 0,
          ts,
          ts,
        );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getProviderById(id)!;
  }

  updateProvider(id: string, input: UpdateProviderInput): ProviderDTO | null {
    const existing = this.db
      .prepare('SELECT * FROM provider_configs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const nextType = input.type ?? String(existing.type);
    const nextBaseUrl = input.baseUrl !== undefined ? input.baseUrl || null : (existing.base_url as string | null);
    assertProviderBaseUrl(nextType, nextBaseUrl);
    // Changing where a stored key will be sent requires re-entering it,
    // otherwise a baseUrl edit silently exfiltrates the old key.
    const destinationChanged =
      nextType !== String(existing.type) ||
      (nextBaseUrl ?? '') !== String(existing.base_url ?? '');
    if (destinationChanged && String(existing.encrypted_api_key ?? '') && !input.apiKey) {
      throw new ValidationError('Re-enter the API key when changing provider type or baseUrl');
    }

    const ts = nowIso();
    const encrypted =
      input.apiKey !== undefined
        ? input.apiKey
          ? this.vault.encrypt(input.apiKey)
          : ''
        : String(existing.encrypted_api_key ?? '');

    this.db.exec('BEGIN;');
    try {
      if (input.isDefault) {
        this.db.prepare('UPDATE provider_configs SET is_default = 0').run();
      }
      this.db
        .prepare(
          `UPDATE provider_configs
           SET name = ?, type = ?, base_url = ?, encrypted_api_key = ?, default_model = ?, is_default = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.name ?? String(existing.name),
          input.type ?? String(existing.type),
          input.baseUrl !== undefined
            ? input.baseUrl || null
            : (existing.base_url as string | null),
          encrypted,
          input.defaultModel ?? String(existing.default_model),
          input.isDefault !== undefined
            ? input.isDefault
              ? 1
              : 0
            : Number(existing.is_default),
          ts,
          id,
        );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getProviderById(id);
  }

  recordProviderTestResult(
    id: string,
    status: 'ok' | 'error',
    message: string,
  ): ProviderDTO | null {
    const ts = nowIso();
    this.db
      .prepare(
        'UPDATE provider_configs SET last_tested_at = ?, last_test_status = ?, last_test_message = ?, updated_at = ? WHERE id = ?',
      )
      .run(ts, status, message, ts, id);
    return this.getProviderById(id);
  }

  deleteProvider(id: string): boolean {
    return (
      this.db.prepare('DELETE FROM provider_configs WHERE id = ?').run(id)
        .changes > 0
    );
  }

  private mapProviderRow(r: Record<string, unknown>): ProviderDTO {
    const encrypted = String(r.encrypted_api_key ?? '');
    let maskedKey: string | null = null;
    let hasApiKey = false;
    if (encrypted) {
      hasApiKey = true;
      try {
        maskedKey = SecretVault.maskSecret(this.vault.decrypt(encrypted));
      } catch {
        maskedKey = '••••••••';
      }
    }
    return {
      id: String(r.id),
      name: String(r.name),
      type: String(r.type) as ProviderType,
      baseUrl: r.base_url ? String(r.base_url) : null,
      hasApiKey,
      maskedKey,
      defaultModel: String(r.default_model),
      isDefault: Boolean(r.is_default),
      source: 'database',
      lastTestedAt: r.last_tested_at ? String(r.last_tested_at) : null,
      lastTestStatus: r.last_test_status
        ? (String(r.last_test_status) as 'ok' | 'error')
        : null,
      lastTestMessage: r.last_test_message ? String(r.last_test_message) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Cognitive Engine Sessions & Steps ──────────────────────────────────────
  listCognitiveSessions(workspaceId: string): CognitiveSessionDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM cognitive_sessions WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCognitiveSession(r));
  }

  getCognitiveSession(id: string): CognitiveSessionDTO | null {
    const row = this.db
      .prepare('SELECT * FROM cognitive_sessions WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCognitiveSession(row) : null;
  }

  createCognitiveSession(params: {
    workspaceId: string;
    title: string;
    mode?: CognitiveMode;
    providerId?: string | null;
    model?: string | null;
  }): CognitiveSessionDTO {
    const id = newId('cog');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO cognitive_sessions (id, workspace_id, title, mode, provider_id, model, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'idle', ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.title,
        params.mode ?? 'auto',
        params.providerId ?? null,
        params.model ?? null,
        ts,
        ts,
      );
    return this.getCognitiveSession(id)!;
  }

  updateCognitiveSessionStatus(
    id: string,
    status: CognitiveSessionDTO['status'],
    providerId?: string | null,
    model?: string | null,
    mode?: CognitiveMode,
  ): void {
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE cognitive_sessions
         SET status = ?, provider_id = COALESCE(?, provider_id), model = COALESCE(?, model), mode = COALESCE(?, mode), updated_at = ?
         WHERE id = ?`,
      )
      .run(
        status,
        providerId ?? null,
        model ?? null,
        mode ?? null,
        ts,
        id,
      );
  }

  deleteCognitiveSession(id: string): boolean {
    return (
      this.db.prepare('DELETE FROM cognitive_sessions WHERE id = ?').run(id)
        .changes > 0
    );
  }

  appendCognitiveStep(params: {
    sessionId: string;
    runId: string;
    stepIndex: number;
    type: CognitiveStepType;
    title: string;
    content: string;
    metadata?: Record<string, unknown>;
    latencyMs?: number;
    tokensIn?: number;
    tokensOut?: number;
  }): CognitiveStepDTO {
    const id = newId('step');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO cognitive_steps
         (id, session_id, run_id, step_index, type, title, content, metadata_json, latency_ms, tokens_in, tokens_out, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.sessionId,
        params.runId,
        params.stepIndex,
        params.type,
        params.title,
        params.content,
        JSON.stringify(params.metadata ?? {}),
        params.latencyMs ?? 0,
        params.tokensIn ?? 0,
        params.tokensOut ?? 0,
        ts,
      );
    this.db
      .prepare('UPDATE cognitive_sessions SET updated_at = ? WHERE id = ?')
      .run(ts, params.sessionId);

    return {
      id,
      sessionId: params.sessionId,
      runId: params.runId,
      stepIndex: params.stepIndex,
      type: params.type,
      title: params.title,
      content: params.content,
      metadata: params.metadata ?? {},
      latencyMs: params.latencyMs ?? 0,
      tokensIn: params.tokensIn ?? 0,
      tokensOut: params.tokensOut ?? 0,
      createdAt: ts,
    };
  }

  listCognitiveSteps(sessionId: string): CognitiveStepDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM cognitive_steps WHERE session_id = ? ORDER BY created_at ASC, step_index ASC',
      )
      .all(sessionId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      runId: String(r.run_id),
      stepIndex: Number(r.step_index),
      type: String(r.type) as CognitiveStepType,
      title: String(r.title),
      content: String(r.content),
      metadata: parseJson<Record<string, unknown>>(
        String(r.metadata_json),
        {},
      ),
      latencyMs: Number(r.latency_ms ?? 0),
      tokensIn: Number(r.tokens_in ?? 0),
      tokensOut: Number(r.tokens_out ?? 0),
      createdAt: String(r.created_at),
    }));
  }

  private mapCognitiveSession(r: Record<string, unknown>): CognitiveSessionDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      title: String(r.title),
      mode: String(r.mode || 'auto') as CognitiveMode,
      providerId: r.provider_id ? String(r.provider_id) : null,
      model: r.model ? String(r.model) : null,
      status: String(r.status) as CognitiveSessionDTO['status'],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Persistent Memory Nodes ─────────────────────────────────────────────────
  listMemoryNodes(workspaceId: string): StoredMemoryRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM memory_nodes WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemoryRow(r));
  }

  createMemoryNode(
    input: CreateMemoryInput & {
      embedding?: number[] | null;
      embeddingModel?: string | null;
    },
  ): StoredMemoryRecord {
    const id = newId('mem');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO memory_nodes
         (id, workspace_id, kind, title, content, tags_json, importance, source, embedding_json, embedding_model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.workspaceId,
        input.kind ?? 'insight',
        input.title,
        input.content,
        JSON.stringify(input.tags ?? []),
        input.importance ?? 0.7,
        input.source ?? 'manual',
        input.embedding ? JSON.stringify(input.embedding) : null,
        input.embeddingModel ?? null,
        ts,
        ts,
      );
    const row = this.db
      .prepare('SELECT * FROM memory_nodes WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapMemoryRow(row);
  }

  deleteMemoryNode(id: string): boolean {
    return (
      this.db.prepare('DELETE FROM memory_nodes WHERE id = ?').run(id).changes >
      0
    );
  }

  private mapMemoryRow(r: Record<string, unknown>): StoredMemoryRecord {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      kind: String(r.kind) as MemoryKind,
      title: String(r.title),
      content: String(r.content),
      tags: parseJson<string[]>(String(r.tags_json), []),
      importance: Number(r.importance ?? 0.7),
      source: String(r.source ?? 'manual'),
      embeddingModel: r.embedding_model ? String(r.embedding_model) : null,
      embedding: r.embedding_json
        ? parseJson<number[] | null>(String(r.embedding_json), null)
        : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── ThinkSpaces & Innovation Lab ────────────────────────────────────────────
  listThinkSpaces(workspaceId: string): ThinkSpaceDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM thinkspaces WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      title: String(r.title),
      description: String(r.description ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  getThinkSpace(id: string): ThinkSpaceDTO | null {
    const r = this.db
      .prepare('SELECT * FROM thinkspaces WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      title: String(r.title),
      description: String(r.description ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createThinkSpace(
    workspaceId: string,
    title: string,
    description = '',
  ): ThinkSpaceDTO {
    const id = newId('ts');
    const ts = nowIso();
    this.db
      .prepare(
        'INSERT INTO thinkspaces (id, workspace_id, title, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, workspaceId, title, description, ts, ts);
    return this.getThinkSpace(id)!;
  }

  deleteThinkSpace(id: string): boolean {
    return (
      this.db.prepare('DELETE FROM thinkspaces WHERE id = ?').run(id).changes >
      0
    );
  }

  getThinkSpaceGraph(thinkspaceId: string): {
    thinkspace: ThinkSpaceDTO;
    nodes: ThinkSpaceNodeDTO[];
    edges: ThinkSpaceEdgeDTO[];
  } | null {
    const ts = this.getThinkSpace(thinkspaceId);
    if (!ts) return null;

    const nodeRows = this.db
      .prepare(
        'SELECT * FROM thinkspace_nodes WHERE thinkspace_id = ? ORDER BY created_at ASC',
      )
      .all(thinkspaceId) as Array<Record<string, unknown>>;

    const edgeRows = this.db
      .prepare(
        'SELECT * FROM thinkspace_edges WHERE thinkspace_id = ? ORDER BY created_at ASC',
      )
      .all(thinkspaceId) as Array<Record<string, unknown>>;

    return {
      thinkspace: ts,
      nodes: nodeRows.map((r) => this.mapThinkSpaceNode(r)),
      edges: edgeRows.map((r) => this.mapThinkSpaceEdge(r)),
    };
  }

  createThinkSpaceNode(
    thinkspaceId: string,
    input: {
      type?: ThinkSpaceNodeType;
      title: string;
      content?: string;
      x?: number;
      y?: number;
      metadata?: Record<string, unknown>;
    },
  ): ThinkSpaceNodeDTO {
    const id = newId('tsn');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO thinkspace_nodes
         (id, thinkspace_id, type, title, content, x, y, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        thinkspaceId,
        input.type ?? 'hypothesis',
        input.title,
        input.content ?? '',
        input.x ?? 120,
        input.y ?? 120,
        JSON.stringify(input.metadata ?? {}),
        ts,
        ts,
      );
    this.db
      .prepare('UPDATE thinkspaces SET updated_at = ? WHERE id = ?')
      .run(ts, thinkspaceId);
    const row = this.db
      .prepare('SELECT * FROM thinkspace_nodes WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapThinkSpaceNode(row);
  }

  updateThinkSpaceNode(
    nodeId: string,
    patch: Partial<{
      type: ThinkSpaceNodeType;
      title: string;
      content: string;
      x: number;
      y: number;
      metadata: Record<string, unknown>;
    }>,
  ): ThinkSpaceNodeDTO | null {
    const existing = this.db
      .prepare('SELECT * FROM thinkspace_nodes WHERE id = ?')
      .get(nodeId) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE thinkspace_nodes
         SET type = ?, title = ?, content = ?, x = ?, y = ?, metadata_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.type ?? String(existing.type),
        patch.title ?? String(existing.title),
        patch.content ?? String(existing.content),
        patch.x ?? Number(existing.x),
        patch.y ?? Number(existing.y),
        patch.metadata !== undefined
          ? JSON.stringify(patch.metadata)
          : String(existing.metadata_json),
        ts,
        nodeId,
      );
    this.db
      .prepare('UPDATE thinkspaces SET updated_at = ? WHERE id = ?')
      .run(ts, String(existing.thinkspace_id));
    const row = this.db
      .prepare('SELECT * FROM thinkspace_nodes WHERE id = ?')
      .get(nodeId) as Record<string, unknown>;
    return this.mapThinkSpaceNode(row);
  }

  deleteThinkSpaceNode(nodeId: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM thinkspace_nodes WHERE id = ?')
        .run(nodeId).changes > 0
    );
  }

  createThinkSpaceEdge(
    thinkspaceId: string,
    input: {
      sourceNodeId: string;
      targetNodeId: string;
      relation?: ThinkSpaceEdgeType;
      label?: string;
    },
  ): ThinkSpaceEdgeDTO {
    const id = newId('tse');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO thinkspace_edges
         (id, thinkspace_id, source_node_id, target_node_id, relation, label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        thinkspaceId,
        input.sourceNodeId,
        input.targetNodeId,
        input.relation ?? 'derives',
        input.label ?? '',
        ts,
      );
    this.db
      .prepare('UPDATE thinkspaces SET updated_at = ? WHERE id = ?')
      .run(ts, thinkspaceId);
    const row = this.db
      .prepare('SELECT * FROM thinkspace_edges WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapThinkSpaceEdge(row);
  }

  deleteThinkSpaceEdge(edgeId: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM thinkspace_edges WHERE id = ?')
        .run(edgeId).changes > 0
    );
  }

  createThinkSpaceLabSession(
    data: Omit<ThinkSpaceLabSessionDTO, 'id' | 'convertedAppId' | 'createdAt'>,
  ): ThinkSpaceLabSessionDTO {
    const id = newId('lab');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO thinkspace_lab_sessions
         (id, thinkspace_id, workspace_id, idea, problem_discovery, solution_directions_json, role_contributions_json, feasibility_json, final_recommendation, roadmap_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        data.thinkspaceId,
        data.workspaceId,
        data.idea,
        data.problemDiscovery,
        JSON.stringify(data.solutionDirections),
        JSON.stringify(data.roleContributions),
        JSON.stringify(data.feasibility),
        data.finalRecommendation,
        JSON.stringify(data.implementationRoadmap),
        ts,
      );
    return this.getThinkSpaceLabSession(id)!;
  }

  getThinkSpaceLabSession(id: string): ThinkSpaceLabSessionDTO | null {
    const r = this.db
      .prepare('SELECT * FROM thinkspace_lab_sessions WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapLabSessionRow(r) : null;
  }

  listThinkSpaceLabSessions(thinkspaceId: string): ThinkSpaceLabSessionDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM thinkspace_lab_sessions WHERE thinkspace_id = ? ORDER BY created_at DESC',
      )
      .all(thinkspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapLabSessionRow(r));
  }

  markLabConverted(labId: string, appId: string): void {
    this.db
      .prepare(
        'UPDATE thinkspace_lab_sessions SET converted_app_id = ? WHERE id = ?',
      )
      .run(appId, labId);
  }

  private mapLabSessionRow(
    r: Record<string, unknown>,
  ): ThinkSpaceLabSessionDTO {
    return {
      id: String(r.id),
      thinkspaceId: String(r.thinkspace_id),
      workspaceId: String(r.workspace_id),
      idea: String(r.idea),
      problemDiscovery: String(r.problem_discovery),
      solutionDirections: parseJson(String(r.solution_directions_json), []),
      roleContributions: parseJson(String(r.role_contributions_json), []),
      feasibility: parseJson(String(r.feasibility_json), {
        technicalFeasibility: 0,
        marketUtility: 0,
        implementationComplexity: 0,
        securityReadiness: 0,
        overallScore: 0,
        criteriaNotes: [],
      }),
      finalRecommendation: String(r.final_recommendation),
      implementationRoadmap: parseJson(String(r.roadmap_json), []),
      convertedAppId: r.converted_app_id ? String(r.converted_app_id) : null,
      createdAt: String(r.created_at),
    };
  }

  private mapThinkSpaceNode(r: Record<string, unknown>): ThinkSpaceNodeDTO {
    return {
      id: String(r.id),
      thinkspaceId: String(r.thinkspace_id),
      type: String(r.type) as ThinkSpaceNodeType,
      title: String(r.title),
      content: String(r.content ?? ''),
      x: Number(r.x),
      y: Number(r.y),
      metadata: parseJson<Record<string, unknown>>(
        String(r.metadata_json),
        {},
      ),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  private mapThinkSpaceEdge(r: Record<string, unknown>): ThinkSpaceEdgeDTO {
    return {
      id: String(r.id),
      thinkspaceId: String(r.thinkspace_id),
      sourceNodeId: String(r.source_node_id),
      targetNodeId: String(r.target_node_id),
      relation: String(r.relation) as ThinkSpaceEdgeType,
      label: String(r.label ?? ''),
      createdAt: String(r.created_at),
    };
  }

  // ── 25 Specialised Agents ───────────────────────────────────────────────────
  ensureBuiltinAgents(workspaceId: string): void {
    const existing = this.listAgents(workspaceId);
    const existingNames = new Set(existing.map((a) => a.name));

    for (const b of BUILTIN_SPECIALIST_AGENTS) {
      if (!existingNames.has(b.name)) {
        this.createAgent({ workspaceId, ...b }, true);
      }
    }
  }

  listAgents(workspaceId: string): AgentDefinitionDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM agent_definitions WHERE workspace_id = ? ORDER BY is_builtin DESC, created_at ASC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAgentRow(r));
  }

  getAgent(id: string): AgentDefinitionDTO | null {
    const r = this.db
      .prepare('SELECT * FROM agent_definitions WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapAgentRow(r) : null;
  }

  createAgent(
    input: CreateAgentInput,
    isBuiltin = false,
  ): AgentDefinitionDTO {
    const id = newId('agt');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO agent_definitions
         (id, workspace_id, name, role, description, system_prompt, input_schema_json, output_schema_json, provider_id, model, enabled_tools_json, temperature, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.workspaceId,
        input.name,
        input.role,
        input.description ?? '',
        input.systemPrompt,
        JSON.stringify(input.inputSchemaJson ?? {}),
        JSON.stringify(input.outputSchemaJson ?? {}),
        input.providerId ?? null,
        input.model ?? null,
        JSON.stringify(input.enabledTools ?? []),
        input.temperature ?? 0.3,
        isBuiltin ? 1 : 0,
        ts,
        ts,
      );
    return this.getAgent(id)!;
  }

  updateAgent(
    id: string,
    patch: Partial<CreateAgentInput>,
  ): AgentDefinitionDTO | null {
    const existing = this.getAgent(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE agent_definitions
         SET name = ?, role = ?, description = ?, system_prompt = ?, provider_id = ?, model = ?, enabled_tools_json = ?, temperature = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.name ?? existing.name,
        patch.role ?? existing.role,
        patch.description ?? existing.description,
        patch.systemPrompt ?? existing.systemPrompt,
        patch.providerId !== undefined ? patch.providerId : existing.providerId,
        patch.model !== undefined ? patch.model : existing.model,
        patch.enabledTools
          ? JSON.stringify(patch.enabledTools)
          : JSON.stringify(existing.enabledTools),
        patch.temperature ?? existing.temperature,
        ts,
        id,
      );
    return this.getAgent(id);
  }

  recordAgentMetrics(
    agentId: string,
    succeeded: boolean,
    latencyMs: number,
    tokens: number,
  ): void {
    this.db
      .prepare(
        `UPDATE agent_definitions
         SET tasks_completed = tasks_completed + ?,
             tasks_failed = tasks_failed + ?,
             total_latency_ms = total_latency_ms + ?,
             total_tokens = total_tokens + ?
         WHERE id = ?`,
      )
      .run(
        succeeded ? 1 : 0,
        succeeded ? 0 : 1,
        Math.max(0, Math.round(latencyMs)),
        Math.max(0, Math.round(tokens)),
        agentId,
      );
  }

  deleteAgent(id: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM agent_definitions WHERE id = ?')
        .run(id).changes > 0
    );
  }

  private mapAgentRow(r: Record<string, unknown>): AgentDefinitionDTO {
    const completed = Number(r.tasks_completed ?? 0);
    const failed = Number(r.tasks_failed ?? 0);
    const totalCalls = completed + failed;
    const totalLatency = Number(r.total_latency_ms ?? 0);
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      role: String(r.role),
      description: String(r.description ?? ''),
      systemPrompt: String(r.system_prompt),
      inputSchema: parseJson<Record<string, unknown>>(
        String(r.input_schema_json ?? '{}'),
        {},
      ),
      outputSchema: parseJson<Record<string, unknown>>(
        String(r.output_schema_json ?? '{}'),
        {},
      ),
      providerId: r.provider_id ? String(r.provider_id) : null,
      model: r.model ? String(r.model) : null,
      enabledTools: parseJson<string[]>(String(r.enabled_tools_json), []),
      temperature: Number(r.temperature ?? 0.3),
      isBuiltin: Boolean(r.is_builtin),
      tasksCompleted: completed,
      tasksFailed: failed,
      avgLatencyMs: totalCalls > 0 ? Math.round(totalLatency / totalCalls) : 0,
      totalTokens: Number(r.total_tokens ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Orchestration Runs & Tasks ──────────────────────────────────────────────
  createOrchestrationRun(params: {
    workspaceId: string;
    goal: string;
    strategy: OrchestrationStrategy;
    providerId?: string | null;
    model?: string | null;
  }): OrchestrationRunDTO {
    const id = newId('run');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO orchestration_runs
         (id, workspace_id, goal, strategy, status, provider_id, model, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.goal,
        params.strategy,
        params.providerId ?? null,
        params.model ?? null,
        ts,
      );
    return this.getOrchestrationRun(id)!;
  }

  updateOrchestrationRun(
    id: string,
    patch: Partial<{
      status: RunStatus;
      providerId: string | null;
      model: string | null;
      planRationale: string;
      finalSynthesis: string;
      error: string | null;
      totalTokensIn: number;
      totalTokensOut: number;
      startedAt: string | null;
      completedAt: string | null;
    }>,
  ): OrchestrationRunDTO | null {
    const existing = this.getOrchestrationRun(id);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE orchestration_runs
         SET status = ?, provider_id = ?, model = ?, plan_rationale = ?, final_synthesis = ?, error = ?,
             total_tokens_in = ?, total_tokens_out = ?, started_at = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.providerId !== undefined ? patch.providerId : existing.providerId,
        patch.model !== undefined ? patch.model : existing.model,
        patch.planRationale ?? existing.planRationale,
        patch.finalSynthesis ?? existing.finalSynthesis,
        patch.error !== undefined ? patch.error : existing.error,
        patch.totalTokensIn ?? existing.totalTokensIn,
        patch.totalTokensOut ?? existing.totalTokensOut,
        patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
        patch.completedAt !== undefined
          ? patch.completedAt
          : existing.completedAt,
        id,
      );
    return this.getOrchestrationRun(id);
  }

  createAgentTask(params: {
    runId: string;
    taskKey: string;
    title: string;
    instruction: string;
    agentId: string;
    agentName: string;
    dependsOn: string[];
  }): AgentTaskDTO {
    const id = newId('tsk');
    this.db
      .prepare(
        `INSERT INTO agent_tasks
         (id, run_id, task_key, title, instruction, agent_id, agent_name, depends_on_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(
        id,
        params.runId,
        params.taskKey,
        params.title,
        params.instruction,
        params.agentId,
        params.agentName,
        JSON.stringify(params.dependsOn),
      );
    return this.getAgentTask(id)!;
  }

  updateAgentTask(
    id: string,
    patch: Partial<{
      status: TaskStatus;
      output: string;
      toolTrace: AgentTaskDTO['toolTrace'];
      error: string | null;
      tokensIn: number;
      tokensOut: number;
      latencyMs: number;
      startedAt: string | null;
      completedAt: string | null;
    }>,
  ): AgentTaskDTO | null {
    const existing = this.getAgentTask(id);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE agent_tasks
         SET status = ?, output = ?, tool_trace_json = ?, error = ?, tokens_in = ?, tokens_out = ?, latency_ms = ?, started_at = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.output ?? existing.output,
        patch.toolTrace
          ? JSON.stringify(patch.toolTrace)
          : JSON.stringify(existing.toolTrace),
        patch.error !== undefined ? patch.error : existing.error,
        patch.tokensIn ?? existing.tokensIn,
        patch.tokensOut ?? existing.tokensOut,
        patch.latencyMs ?? existing.latencyMs,
        patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
        patch.completedAt !== undefined
          ? patch.completedAt
          : existing.completedAt,
        id,
      );
    return this.getAgentTask(id);
  }

  getAgentTask(id: string): AgentTaskDTO | null {
    const r = this.db
      .prepare('SELECT * FROM agent_tasks WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapAgentTaskRow(r) : null;
  }

  listOrchestrationRuns(workspaceId: string): OrchestrationRunDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM orchestration_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapOrchestrationRunRow(r));
  }

  getOrchestrationRun(id: string): OrchestrationRunDTO | null {
    const r = this.db
      .prepare('SELECT * FROM orchestration_runs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapOrchestrationRunRow(r) : null;
  }

  private mapOrchestrationRunRow(
    r: Record<string, unknown>,
  ): OrchestrationRunDTO {
    const runId = String(r.id);
    const taskRows = this.db
      .prepare('SELECT * FROM agent_tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return {
      id: runId,
      workspaceId: String(r.workspace_id),
      goal: String(r.goal),
      strategy: String(r.strategy) as OrchestrationStrategy,
      status: String(r.status) as RunStatus,
      providerId: r.provider_id ? String(r.provider_id) : null,
      model: r.model ? String(r.model) : null,
      planRationale: String(r.plan_rationale ?? ''),
      finalSynthesis: String(r.final_synthesis ?? ''),
      error: r.error ? String(r.error) : null,
      totalTokensIn: Number(r.total_tokens_in ?? 0),
      totalTokensOut: Number(r.total_tokens_out ?? 0),
      createdAt: String(r.created_at),
      startedAt: r.started_at ? String(r.started_at) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
      tasks: taskRows.map((t) => this.mapAgentTaskRow(t)),
    };
  }

  private mapAgentTaskRow(r: Record<string, unknown>): AgentTaskDTO {
    return {
      id: String(r.id),
      runId: String(r.run_id),
      taskKey: String(r.task_key),
      title: String(r.title),
      instruction: String(r.instruction),
      agentId: String(r.agent_id),
      agentName: String(r.agent_name),
      dependsOn: parseJson<string[]>(String(r.depends_on_json), []),
      status: String(r.status) as TaskStatus,
      output: String(r.output ?? ''),
      toolTrace: parseJson<AgentTaskDTO['toolTrace']>(
        String(r.tool_trace_json),
        [],
      ),
      error: r.error ? String(r.error) : null,
      tokensIn: Number(r.tokens_in ?? 0),
      tokensOut: Number(r.tokens_out ?? 0),
      latencyMs: Number(r.latency_ms ?? 0),
      startedAt: r.started_at ? String(r.started_at) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
    };
  }

  // ── Generated Applications Library ──────────────────────────────────────────
  createApplication(params: {
    workspaceId: string;
    name: string;
    slug: string;
    description: string;
    category: string;
    language?: string;
    techStack: string[];
    rootPath: string;
    githubRepo: string;
    readmeMarkdown?: string;
    /** Disk-rehydrated apps keep their original creation time. */
    createdAt?: string;
  }): GeneratedApplicationDTO {
    const id = newId('app');
    const ts = params.createdAt || nowIso();
    this.db
      .prepare(
        `INSERT INTO generated_applications
         (id, workspace_id, name, slug, description, category, language, tech_stack_json, root_path, github_repo, readme_markdown, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.name,
        params.slug,
        params.description,
        params.category,
        params.language || 'nodejs',
        JSON.stringify(params.techStack),
        params.rootPath,
        params.githubRepo,
        params.readmeMarkdown ?? '',
        ts,
        ts,
      );
    return this.getApplication(id)!;
  }

  updateApplication(
    id: string,
    patch: Partial<{
      buildStatus: GeneratedApplicationDTO['buildStatus'];
      testStatus: GeneratedApplicationDTO['testStatus'];
      deploymentStatus: GeneratedApplicationDTO['deploymentStatus'];
      previewPort: number | null;
      previewUrl: string | null;
      githubBranch: string;
      latestCommitSha: string | null;
      buildLog: string;
      testLog: string;
      readmeMarkdown: string;
      techStack: string[];
      description: string;
    }>,
  ): GeneratedApplicationDTO | null {
    const cur = this.getApplication(id);
    if (!cur) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE generated_applications
         SET build_status = ?, test_status = ?, deployment_status = ?,
             preview_port = ?, preview_url = ?, github_branch = ?, latest_commit_sha = ?,
             build_log = ?, test_log = ?, readme_markdown = ?, tech_stack_json = ?, description = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.buildStatus ?? cur.buildStatus,
        patch.testStatus ?? cur.testStatus,
        patch.deploymentStatus ?? cur.deploymentStatus,
        patch.previewPort !== undefined ? patch.previewPort : cur.previewPort,
        patch.previewUrl !== undefined ? patch.previewUrl : cur.previewUrl,
        patch.githubBranch ?? cur.githubBranch,
        patch.latestCommitSha !== undefined
          ? patch.latestCommitSha
          : cur.latestCommitSha,
        patch.buildLog ?? cur.buildLog,
        patch.testLog ?? cur.testLog,
        patch.readmeMarkdown ?? cur.readmeMarkdown,
        patch.techStack
          ? JSON.stringify(patch.techStack)
          : JSON.stringify(cur.techStack),
        patch.description ?? cur.description,
        ts,
        id,
      );
    return this.getApplication(id);
  }

  listApplications(workspaceId: string): GeneratedApplicationDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM generated_applications WHERE workspace_id = ? ORDER BY created_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAppRow(r));
  }

  getApplication(id: string): GeneratedApplicationDTO | null {
    const r = this.db
      .prepare('SELECT * FROM generated_applications WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapAppRow(r) : null;
  }

  deleteApplication(id: string): boolean {
    const app = this.getApplication(id);
    if (!app) return false;
    // Tombstone the slug so disk rehydration does not resurrect an app
    // the operator deliberately removed from the library.
    this.db
      .prepare(
        `INSERT INTO application_tombstones (workspace_id, slug, deleted_at)
         VALUES (?, ?, ?)
         ON CONFLICT(workspace_id, slug) DO UPDATE SET deleted_at = excluded.deleted_at`,
      )
      .run(app.workspaceId, app.slug, nowIso());
    return (
      this.db.prepare('DELETE FROM generated_applications WHERE id = ?').run(id)
        .changes > 0
    );
  }

  listApplicationTombstoneSlugs(workspaceId: string): string[] {
    const rows = this.db
      .prepare(
        'SELECT slug FROM application_tombstones WHERE workspace_id = ?',
      )
      .all(workspaceId) as Array<{ slug: string }>;
    return rows.map((r) => String(r.slug));
  }

  private mapAppRow(r: Record<string, unknown>): GeneratedApplicationDTO {
    const id = String(r.id);
    const bugTotal = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) as c FROM bug_reports WHERE application_id = ?')
          .get(id) as { c: number }
      ).c,
    );
    const bugOpen = Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) as c FROM bug_reports WHERE application_id = ? AND status != 'resolved'",
          )
          .get(id) as { c: number }
      ).c,
    );

    return {
      id,
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      slug: String(r.slug),
      description: String(r.description),
      category: String(r.category),
      language: String(r.language ?? 'nodejs'),
      techStack: parseJson<string[]>(String(r.tech_stack_json), []),
      rootPath: String(r.root_path),
      buildStatus: String(r.build_status) as GeneratedApplicationDTO['buildStatus'],
      testStatus: String(r.test_status) as GeneratedApplicationDTO['testStatus'],
      deploymentStatus: String(
        r.deployment_status,
      ) as GeneratedApplicationDTO['deploymentStatus'],
      previewPort: r.preview_port !== null ? Number(r.preview_port) : null,
      previewUrl: r.preview_url ? String(r.preview_url) : null,
      githubRepo: String(r.github_repo),
      githubBranch: String(r.github_branch),
      latestCommitSha: r.latest_commit_sha ? String(r.latest_commit_sha) : null,
      bugCount: bugTotal,
      openBugCount: bugOpen,
      buildLog: String(r.build_log ?? ''),
      testLog: String(r.test_log ?? ''),
      readmeMarkdown: String(r.readme_markdown ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Bug Intelligence & Repairs ──────────────────────────────────────────────
  createBugReport(params: {
    workspaceId: string;
    applicationId: string;
    applicationName: string;
    title: string;
    severity: BugSeverity;
    category: string;
    affectedFiles: string[];
    rootCause: string;
    evidence: string;
    proposedRepair?: string;
    status?: BugStatus;
  }): BugReportDTO {
    const id = newId('bug');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO bug_reports
         (id, workspace_id, application_id, application_name, title, severity, category, affected_files_json, root_cause, evidence, proposed_repair, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.applicationId,
        params.applicationName,
        params.title,
        params.severity,
        params.category,
        JSON.stringify(params.affectedFiles),
        params.rootCause,
        params.evidence,
        params.proposedRepair ?? '',
        params.status ?? 'open',
        ts,
        ts,
      );
    return this.getBugReport(id)!;
  }

  updateBugReport(
    id: string,
    patch: Partial<{
      rootCause: string;
      proposedRepair: string;
      repairBranch: string | null;
      repairCommitSha: string | null;
      verificationLog: string;
      status: BugStatus;
    }>,
  ): BugReportDTO | null {
    const cur = this.getBugReport(id);
    if (!cur) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE bug_reports
         SET root_cause = ?, proposed_repair = ?, repair_branch = ?, repair_commit_sha = ?, verification_log = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.rootCause ?? cur.rootCause,
        patch.proposedRepair ?? cur.proposedRepair,
        patch.repairBranch !== undefined ? patch.repairBranch : cur.repairBranch,
        patch.repairCommitSha !== undefined
          ? patch.repairCommitSha
          : cur.repairCommitSha,
        patch.verificationLog ?? cur.verificationLog,
        patch.status ?? cur.status,
        ts,
        id,
      );
    return this.getBugReport(id);
  }

  listBugReports(workspaceId: string, applicationId?: string): BugReportDTO[] {
    const rows = applicationId
      ? (this.db
          .prepare(
            'SELECT * FROM bug_reports WHERE workspace_id = ? AND application_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId, applicationId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT * FROM bug_reports WHERE workspace_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapBugRow(r));
  }

  getBugReport(id: string): BugReportDTO | null {
    const r = this.db
      .prepare('SELECT * FROM bug_reports WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapBugRow(r) : null;
  }

  private mapBugRow(r: Record<string, unknown>): BugReportDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      applicationId: String(r.application_id),
      applicationName: String(r.application_name),
      title: String(r.title),
      severity: String(r.severity) as BugSeverity,
      category: String(r.category),
      affectedFiles: parseJson<string[]>(String(r.affected_files_json), []),
      rootCause: String(r.root_cause ?? ''),
      evidence: String(r.evidence ?? ''),
      proposedRepair: String(r.proposed_repair ?? ''),
      repairBranch: r.repair_branch ? String(r.repair_branch) : null,
      repairCommitSha: r.repair_commit_sha ? String(r.repair_commit_sha) : null,
      verificationLog: String(r.verification_log ?? ''),
      status: String(r.status) as BugStatus,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Scheduler Runs & Engineering Reports ────────────────────────────────────
  createSchedulerRun(params: {
    workspaceId: string;
    jobName: string;
    runDateIst: string;
    triggerType: SchedulerRunDTO['triggerType'];
  }): SchedulerRunDTO {
    const id = newId('sch');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO scheduler_runs
         (id, workspace_id, job_name, run_date_ist, status, trigger_type, started_at)
         VALUES (?, ?, ?, ?, 'running', ?, ?)`,
      )
      .run(id, params.workspaceId, params.jobName, params.runDateIst, params.triggerType, ts);
    return this.getSchedulerRun(id)!;
  }

  updateSchedulerRun(
    id: string,
    patch: Partial<{
      status: SchedulerRunDTO['status'];
      summary: string;
      generatedAppId: string | null;
      reportId: string | null;
      error: string | null;
      completedAt: string | null;
    }>,
  ): SchedulerRunDTO | null {
    const cur = this.getSchedulerRun(id);
    if (!cur) return null;
    this.db
      .prepare(
        `UPDATE scheduler_runs
         SET status = ?, summary = ?, generated_app_id = ?, report_id = ?, error = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        patch.summary ?? cur.summary,
        patch.generatedAppId !== undefined
          ? patch.generatedAppId
          : cur.generatedAppId,
        patch.reportId !== undefined ? patch.reportId : cur.reportId,
        patch.error !== undefined ? patch.error : cur.error,
        patch.completedAt !== undefined ? patch.completedAt : cur.completedAt,
        id,
      );
    return this.getSchedulerRun(id);
  }

  getSchedulerRun(id: string): SchedulerRunDTO | null {
    const r = this.db
      .prepare('SELECT * FROM scheduler_runs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapSchedulerRunRow(r) : null;
  }

  listSchedulerRuns(workspaceId: string): SchedulerRunDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM scheduler_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT 50',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSchedulerRunRow(r));
  }

  hasRunForIstDate(workspaceId: string, runDateIst: string): boolean {
    const row = this.db
      .prepare(
        "SELECT id FROM scheduler_runs WHERE workspace_id = ? AND run_date_ist = ? AND status IN ('running', 'completed') LIMIT 1",
      )
      .get(workspaceId, runDateIst) as { id?: string } | undefined;
    return Boolean(row?.id);
  }

  private mapSchedulerRunRow(r: Record<string, unknown>): SchedulerRunDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      jobName: String(r.job_name),
      runDateIst: String(r.run_date_ist),
      status: String(r.status) as SchedulerRunDTO['status'],
      triggerType: String(r.trigger_type) as SchedulerRunDTO['triggerType'],
      summary: String(r.summary ?? ''),
      generatedAppId: r.generated_app_id ? String(r.generated_app_id) : null,
      reportId: r.report_id ? String(r.report_id) : null,
      error: r.error ? String(r.error) : null,
      startedAt: String(r.started_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
    };
  }

  createEngineeringReport(params: {
    workspaceId: string;
    title: string;
    reportType: EngineeringReportDTO['reportType'];
    markdown: string;
    metrics?: Record<string, unknown>;
    filePath?: string | null;
  }): EngineeringReportDTO {
    const id = newId('rep');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO engineering_reports (id, workspace_id, title, report_type, markdown, metrics_json, file_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.title,
        params.reportType,
        params.markdown,
        JSON.stringify(params.metrics ?? {}),
        params.filePath ?? null,
        ts,
      );
    return {
      id,
      workspaceId: params.workspaceId,
      title: params.title,
      reportType: params.reportType,
      markdown: params.markdown,
      metrics: params.metrics ?? {},
      filePath: params.filePath ?? null,
      createdAt: ts,
    };
  }

  listEngineeringReports(workspaceId: string): EngineeringReportDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM engineering_reports WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      title: String(r.title),
      reportType: String(r.report_type) as EngineeringReportDTO['reportType'],
      markdown: String(r.markdown),
      metrics: parseJson<Record<string, unknown>>(String(r.metrics_json), {}),
      filePath: r.file_path ? String(r.file_path) : null,
      createdAt: String(r.created_at),
    }));
  }

  // ── Growth & Publicity Engine ───────────────────────────────────────────────
  upsertGrowthProfile(params: {
    workspaceId: string;
    applicationId: string;
    applicationName: string;
    seoDescription: string;
    topics: string[];
    readmeScore: number;
    readmeRecommendations: string[];
    targetCommunities: GrowthProfileDTO['targetCommunities'];
  }): GrowthProfileDTO {
    const ts = nowIso();
    const existing = this.db
      .prepare('SELECT id FROM growth_profiles WHERE application_id = ?')
      .get(params.applicationId) as { id?: string } | undefined;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE growth_profiles
           SET seo_description = ?, topics_json = ?, readme_score = ?, readme_recommendations_json = ?, target_communities_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.seoDescription,
          JSON.stringify(params.topics),
          params.readmeScore,
          JSON.stringify(params.readmeRecommendations),
          JSON.stringify(params.targetCommunities),
          ts,
          existing.id,
        );
      return this.getGrowthProfileByApp(params.applicationId)!;
    }

    const id = newId('grp');
    this.db
      .prepare(
        `INSERT INTO growth_profiles
         (id, workspace_id, application_id, application_name, seo_description, topics_json, readme_score, readme_recommendations_json, target_communities_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.applicationId,
        params.applicationName,
        params.seoDescription,
        JSON.stringify(params.topics),
        params.readmeScore,
        JSON.stringify(params.readmeRecommendations),
        JSON.stringify(params.targetCommunities),
        ts,
      );
    return this.getGrowthProfileByApp(params.applicationId)!;
  }

  getGrowthProfileByApp(applicationId: string): GrowthProfileDTO | null {
    const r = this.db
      .prepare('SELECT * FROM growth_profiles WHERE application_id = ?')
      .get(applicationId) as Record<string, unknown> | undefined;
    return r ? this.mapGrowthProfileRow(r) : null;
  }

  listGrowthProfiles(workspaceId: string): GrowthProfileDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM growth_profiles WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGrowthProfileRow(r));
  }

  private mapGrowthProfileRow(r: Record<string, unknown>): GrowthProfileDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      applicationId: String(r.application_id),
      applicationName: String(r.application_name),
      seoDescription: String(r.seo_description),
      topics: parseJson<string[]>(String(r.topics_json), []),
      readmeScore: Number(r.readme_score ?? 0),
      readmeRecommendations: parseJson<string[]>(
        String(r.readme_recommendations_json),
        [],
      ),
      targetCommunities: parseJson(String(r.target_communities_json), []),
      updatedAt: String(r.updated_at),
    };
  }

  createGrowthCampaignItem(params: {
    workspaceId: string;
    applicationId: string;
    channel: GrowthChannel;
    title: string;
    bodyMarkdown: string;
    hashtags: string[];
    scheduledFor?: string | null;
  }): GrowthCampaignItemDTO {
    const id = newId('cmp');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO growth_campaigns
         (id, workspace_id, application_id, channel, title, body_markdown, hashtags_json, approval_status, scheduled_for, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.applicationId,
        params.channel,
        params.title,
        params.bodyMarkdown,
        JSON.stringify(params.hashtags),
        params.scheduledFor ?? null,
        ts,
      );
    const row = this.db
      .prepare('SELECT * FROM growth_campaigns WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapGrowthCampaignRow(row);
  }

  listGrowthCampaigns(
    workspaceId: string,
    applicationId?: string,
  ): GrowthCampaignItemDTO[] {
    const rows = applicationId
      ? (this.db
          .prepare(
            'SELECT * FROM growth_campaigns WHERE workspace_id = ? AND application_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId, applicationId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT * FROM growth_campaigns WHERE workspace_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapGrowthCampaignRow(r));
  }

  updateGrowthCampaignStatus(
    id: string,
    approvalStatus: GrowthCampaignItemDTO['approvalStatus'],
    scheduledFor?: string | null,
  ): GrowthCampaignItemDTO | null {
    const row = this.db
      .prepare('SELECT * FROM growth_campaigns WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const publishedAt =
      approvalStatus === 'published'
        ? nowIso()
        : (row.published_at as string | null);
    this.db
      .prepare(
        `UPDATE growth_campaigns
         SET approval_status = ?, scheduled_for = COALESCE(?, scheduled_for), published_at = ?
         WHERE id = ?`,
      )
      .run(approvalStatus, scheduledFor ?? null, publishedAt, id);
    const updated = this.db
      .prepare('SELECT * FROM growth_campaigns WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapGrowthCampaignRow(updated);
  }

  private mapGrowthCampaignRow(
    r: Record<string, unknown>,
  ): GrowthCampaignItemDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      applicationId: String(r.application_id),
      channel: String(r.channel) as GrowthChannel,
      title: String(r.title),
      bodyMarkdown: String(r.body_markdown),
      hashtags: parseJson<string[]>(String(r.hashtags_json), []),
      approvalStatus: String(
        r.approval_status,
      ) as GrowthCampaignItemDTO['approvalStatus'],
      scheduledFor: r.scheduled_for ? String(r.scheduled_for) : null,
      publishedAt: r.published_at ? String(r.published_at) : null,
      createdAt: String(r.created_at),
    };
  }

  createGrowthAsset(params: {
    workspaceId: string;
    applicationId: string;
    assetType: GrowthAssetDTO['assetType'];
    title: string;
    content: string;
    mimeType: string;
    filePath?: string | null;
  }): GrowthAssetDTO {
    const id = newId('ast');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO growth_assets (id, workspace_id, application_id, asset_type, title, content, mime_type, file_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.applicationId,
        params.assetType,
        params.title,
        params.content,
        params.mimeType,
        params.filePath ?? null,
        ts,
      );
    return {
      id,
      workspaceId: params.workspaceId,
      applicationId: params.applicationId,
      assetType: params.assetType,
      title: params.title,
      content: params.content,
      mimeType: params.mimeType,
      filePath: params.filePath ?? null,
      createdAt: ts,
    };
  }

  listGrowthAssets(
    workspaceId: string,
    applicationId?: string,
  ): GrowthAssetDTO[] {
    const rows = applicationId
      ? (this.db
          .prepare(
            'SELECT * FROM growth_assets WHERE workspace_id = ? AND application_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId, applicationId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT * FROM growth_assets WHERE workspace_id = ? ORDER BY created_at DESC',
          )
          .all(workspaceId) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      applicationId: String(r.application_id),
      assetType: String(r.asset_type) as GrowthAssetDTO['assetType'],
      title: String(r.title),
      content: String(r.content),
      mimeType: String(r.mime_type),
      filePath: r.file_path ? String(r.file_path) : null,
      createdAt: String(r.created_at),
    }));
  }

  recordGrowthAnalyticsSnapshot(
    data: Omit<GrowthAnalyticsSnapshotDTO, 'id' | 'capturedAt'>,
  ): GrowthAnalyticsSnapshotDTO {
    const id = newId('gan');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO growth_analytics
         (id, application_id, github_repo, connected, stars, forks, watchers, open_issues, open_pull_requests, views_14d, clones_14d, note, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        data.applicationId,
        data.githubRepo,
        data.connected ? 1 : 0,
        data.stars,
        data.forks,
        data.watchers,
        data.openIssues,
        data.openPullRequests,
        data.views14d,
        data.clones14d,
        data.note,
        ts,
      );
    return { id, ...data, capturedAt: ts };
  }

  listGrowthAnalytics(applicationId: string): GrowthAnalyticsSnapshotDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM growth_analytics WHERE application_id = ? ORDER BY captured_at DESC LIMIT 30',
      )
      .all(applicationId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      applicationId: String(r.application_id),
      githubRepo: String(r.github_repo),
      connected: Boolean(r.connected),
      stars: Number(r.stars ?? 0),
      forks: Number(r.forks ?? 0),
      watchers: Number(r.watchers ?? 0),
      openIssues: Number(r.open_issues ?? 0),
      openPullRequests: Number(r.open_pull_requests ?? 0),
      views14d: r.views_14d !== null ? Number(r.views_14d) : null,
      clones14d: r.clones_14d !== null ? Number(r.clones_14d) : null,
      note: String(r.note ?? ''),
      capturedAt: String(r.captured_at),
    }));
  }

  // ── Execution Events Telemetry & Workspace Metrics ──────────────────────────
  appendExecutionEvent(params: {
    workspaceId: string;
    sourceType: ExecutionEventDTO['sourceType'];
    sourceId: string;
    eventType: string;
    payload?: Record<string, unknown>;
  }): ExecutionEventDTO {
    const id = newId('evt');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO execution_events (id, workspace_id, source_type, source_id, event_type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.sourceType,
        params.sourceId,
        params.eventType,
        JSON.stringify(params.payload ?? {}),
        ts,
      );
    return {
      id,
      workspaceId: params.workspaceId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      eventType: params.eventType,
      payload: params.payload ?? {},
      createdAt: ts,
    };
  }

  listExecutionEvents(workspaceId: string, limit = 60): ExecutionEventDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM execution_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(workspaceId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      sourceType: String(r.source_type) as ExecutionEventDTO['sourceType'],
      sourceId: String(r.source_id),
      eventType: String(r.event_type),
      payload: parseJson<Record<string, unknown>>(String(r.payload_json), {}),
      createdAt: String(r.created_at),
    }));
  }

  getWorkspaceMetrics(workspaceId: string) {
    const scalar = (sql: string, ...args: (string | number)[]) =>
      Number(
        (this.db.prepare(sql).get(...args) as { val: number | null })?.val ?? 0,
      );

    return {
      cognitiveSessions: scalar(
        'SELECT COUNT(*) as val FROM cognitive_sessions WHERE workspace_id = ?',
        workspaceId,
      ),
      cognitiveSteps: scalar(
        `SELECT COUNT(*) as val FROM cognitive_steps cs
         JOIN cognitive_sessions s ON s.id = cs.session_id
         WHERE s.workspace_id = ?`,
        workspaceId,
      ),
      memoryNodes: scalar(
        'SELECT COUNT(*) as val FROM memory_nodes WHERE workspace_id = ?',
        workspaceId,
      ),
      thinkspaces: scalar(
        'SELECT COUNT(*) as val FROM thinkspaces WHERE workspace_id = ?',
        workspaceId,
      ),
      thinkspaceNodes: scalar(
        `SELECT COUNT(*) as val FROM thinkspace_nodes tn
         JOIN thinkspaces t ON t.id = tn.thinkspace_id
         WHERE t.workspace_id = ?`,
        workspaceId,
      ),
      agents: scalar(
        'SELECT COUNT(*) as val FROM agent_definitions WHERE workspace_id = ?',
        workspaceId,
      ),
      orchestrationRuns: scalar(
        'SELECT COUNT(*) as val FROM orchestration_runs WHERE workspace_id = ?',
        workspaceId,
      ),
      activeMissions: scalar(
        "SELECT COUNT(*) as val FROM orchestration_runs WHERE workspace_id = ? AND status IN ('pending','planning','running','synthesizing')",
        workspaceId,
      ),
      completedRuns: scalar(
        "SELECT COUNT(*) as val FROM orchestration_runs WHERE workspace_id = ? AND status = 'completed'",
        workspaceId,
      ),
      runningAgents: scalar(
        `SELECT COUNT(*) as val FROM agent_tasks at
         JOIN orchestration_runs r ON r.id = at.run_id
         WHERE r.workspace_id = ? AND at.status = 'running'`,
        workspaceId,
      ),
      totalApplications: scalar(
        'SELECT COUNT(*) as val FROM generated_applications WHERE workspace_id = ?',
        workspaceId,
      ),
      successfulBuilds: scalar(
        "SELECT COUNT(*) as val FROM generated_applications WHERE workspace_id = ? AND build_status = 'passed'",
        workspaceId,
      ),
      deployedApplications: scalar(
        "SELECT COUNT(*) as val FROM generated_applications WHERE workspace_id = ? AND deployment_status IN ('running_local', 'deployed')",
        workspaceId,
      ),
      detectedBugs: scalar(
        'SELECT COUNT(*) as val FROM bug_reports WHERE workspace_id = ?',
        workspaceId,
      ),
      resolvedBugs: scalar(
        "SELECT COUNT(*) as val FROM bug_reports WHERE workspace_id = ? AND status = 'resolved'",
        workspaceId,
      ),
      discoveredProblems: scalar(
        'SELECT COUNT(*) as val FROM discovered_problems WHERE workspace_id = ?',
        workspaceId,
      ),
      verifiedOpportunities: scalar(
        "SELECT COUNT(*) as val FROM discovered_problems WHERE workspace_id = ? AND classification IN ('confirmed_problem', 'reported_problem', 'emerging_opportunity') AND decision != 'reject'",
        workspaceId,
      ),
      openPullRequests: scalar(
        "SELECT COUNT(*) as val FROM pull_request_records WHERE workspace_id = ? AND state = 'open'",
        workspaceId,
      ),
      deadLetterJobs: scalar(
        "SELECT COUNT(*) as val FROM job_queue WHERE workspace_id = ? AND status IN ('failed', 'dead_letter')",
        workspaceId,
      ),
      languageDistribution: (
        this.db
          .prepare(
            'SELECT language, COUNT(*) as count FROM generated_applications WHERE workspace_id = ? GROUP BY language',
          )
          .all(workspaceId) as Array<{ language: string; count: number }>
      ).reduce<Record<string, number>>((acc, row) => {
        acc[String(row.language || 'nodejs')] = Number(row.count);
        return acc;
      }, {}),
      totalTokens:
        scalar(
          `SELECT SUM(cs.tokens_in + cs.tokens_out) as val FROM cognitive_steps cs
           JOIN cognitive_sessions s ON s.id = cs.session_id
           WHERE s.workspace_id = ?`,
          workspaceId,
        ) +
        scalar(
          'SELECT SUM(total_tokens_in + total_tokens_out) as val FROM orchestration_runs WHERE workspace_id = ?',
          workspaceId,
        ),
    };
  }

  // ── Bot Repositories, GitHub Issues, Daily Engineering & Job Queue ──────────
  upsertBotRepository(params: {
    workspaceId: string;
    repoOwner: string;
    repoName: string;
    agentRole: string;
    description: string;
    localPath: string;
    htmlUrl: string;
    defaultBranch?: string;
    latestCommitSha?: string | null;
    openIssuesCount?: number;
    devStatus: BotRepositoryDTO['devStatus'];
    technologies: string[];
    lastVerifiedAt?: string | null;
  }): BotRepositoryDTO {
    const fullName = `${params.repoOwner}/${params.repoName}`;
    const ts = nowIso();
    const existing = this.db
      .prepare('SELECT id FROM bot_repositories WHERE full_name = ?')
      .get(fullName) as { id?: string } | undefined;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE bot_repositories
           SET agent_role = ?, description = ?, local_path = ?, html_url = ?, default_branch = ?,
               latest_commit_sha = COALESCE(?, latest_commit_sha),
               open_issues_count = ?, dev_status = ?, technologies_json = ?,
               last_verified_at = COALESCE(?, last_verified_at), updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.agentRole,
          params.description,
          params.localPath,
          params.htmlUrl,
          params.defaultBranch ?? 'main',
          params.latestCommitSha ?? null,
          params.openIssuesCount ?? 0,
          params.devStatus,
          JSON.stringify(params.technologies),
          params.lastVerifiedAt ?? null,
          ts,
          existing.id,
        );
      return this.getBotRepository(existing.id)!;
    }

    const id = newId('bot');
    this.db
      .prepare(
        `INSERT INTO bot_repositories
         (id, workspace_id, repo_owner, repo_name, full_name, agent_role, description, local_path, html_url, default_branch, latest_commit_sha, open_issues_count, dev_status, technologies_json, last_verified_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.repoOwner,
        params.repoName,
        fullName,
        params.agentRole,
        params.description,
        params.localPath,
        params.htmlUrl,
        params.defaultBranch ?? 'main',
        params.latestCommitSha ?? null,
        params.openIssuesCount ?? 0,
        params.devStatus,
        JSON.stringify(params.technologies),
        params.lastVerifiedAt ?? null,
        ts,
        ts,
      );
    return this.getBotRepository(id)!;
  }

  getBotRepository(id: string): BotRepositoryDTO | null {
    const r = this.db
      .prepare('SELECT * FROM bot_repositories WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapBotRepoRow(r) : null;
  }

  listBotRepositories(workspaceId: string): BotRepositoryDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM bot_repositories WHERE workspace_id = ? ORDER BY repo_name ASC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBotRepoRow(r));
  }

  private mapBotRepoRow(r: Record<string, unknown>): BotRepositoryDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      repoOwner: String(r.repo_owner),
      repoName: String(r.repo_name),
      fullName: String(r.full_name),
      agentRole: String(r.agent_role),
      description: String(r.description ?? ''),
      localPath: String(r.local_path),
      htmlUrl: String(r.html_url),
      defaultBranch: String(r.default_branch ?? 'main'),
      latestCommitSha: r.latest_commit_sha ? String(r.latest_commit_sha) : null,
      openIssuesCount: Number(r.open_issues_count ?? 0),
      devStatus: String(r.dev_status) as BotRepositoryDTO['devStatus'],
      technologies: parseJson<string[]>(String(r.technologies_json), []),
      lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  upsertGithubIssueRecord(params: {
    workspaceId: string;
    repoFullName: string;
    issueNumber: number;
    title: string;
    body: string;
    category: IssueCategory;
    priority: GithubIssueRecordDTO['priority'];
    labels: string[];
    state: 'open' | 'closed';
    htmlUrl: string;
    linkedCommitSha?: string | null;
  }): GithubIssueRecordDTO {
    const ts = nowIso();
    const existing = this.db
      .prepare(
        'SELECT id FROM github_issue_records WHERE repo_full_name = ? AND issue_number = ?',
      )
      .get(params.repoFullName, params.issueNumber) as
      | { id?: string }
      | undefined;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE github_issue_records
           SET title = ?, body = ?, category = ?, priority = ?, labels_json = ?, state = ?, html_url = ?,
               linked_commit_sha = COALESCE(?, linked_commit_sha), updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.title,
          params.body,
          params.category,
          params.priority,
          JSON.stringify(params.labels),
          params.state,
          params.htmlUrl,
          params.linkedCommitSha ?? null,
          ts,
          existing.id,
        );
      return this.getGithubIssueRecord(existing.id)!;
    }

    const id = newId('iss');
    this.db
      .prepare(
        `INSERT INTO github_issue_records
         (id, workspace_id, repo_full_name, issue_number, title, body, category, priority, labels_json, state, html_url, linked_commit_sha, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.repoFullName,
        params.issueNumber,
        params.title,
        params.body,
        params.category,
        params.priority,
        JSON.stringify(params.labels),
        params.state,
        params.htmlUrl,
        params.linkedCommitSha ?? null,
        ts,
        ts,
      );
    return this.getGithubIssueRecord(id)!;
  }

  getGithubIssueRecord(id: string): GithubIssueRecordDTO | null {
    const r = this.db
      .prepare('SELECT * FROM github_issue_records WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapGithubIssueRow(r) : null;
  }

  listGithubIssues(
    workspaceId: string,
    repoFullName?: string,
  ): GithubIssueRecordDTO[] {
    const rows = repoFullName
      ? (this.db
          .prepare(
            'SELECT * FROM github_issue_records WHERE workspace_id = ? AND repo_full_name = ? ORDER BY issue_number DESC',
          )
          .all(workspaceId, repoFullName) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT * FROM github_issue_records WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 100',
          )
          .all(workspaceId) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapGithubIssueRow(r));
  }

  private mapGithubIssueRow(r: Record<string, unknown>): GithubIssueRecordDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      repoFullName: String(r.repo_full_name),
      issueNumber: Number(r.issue_number),
      title: String(r.title),
      body: String(r.body ?? ''),
      category: String(r.category) as IssueCategory,
      priority: String(r.priority) as GithubIssueRecordDTO['priority'],
      labels: parseJson<string[]>(String(r.labels_json), []),
      state: String(r.state) as 'open' | 'closed',
      htmlUrl: String(r.html_url),
      linkedCommitSha: r.linked_commit_sha ? String(r.linked_commit_sha) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  createDailyEngineeringReport(params: {
    workspaceId: string;
    runDateIst: string;
    triggerType: DailyEngineeringReportDTO['triggerType'];
    targetCommits?: number;
  }): DailyEngineeringReportDTO {
    const id = newId('drep');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO daily_engineering_reports
         (id, workspace_id, run_date_ist, status, trigger_type, target_commits, started_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.runDateIst,
        params.triggerType,
        params.targetCommits ?? 10,
        ts,
      );
    return this.getDailyEngineeringReport(id)!;
  }

  updateDailyEngineeringReport(
    id: string,
    patch: Partial<Omit<DailyEngineeringReportDTO, 'id' | 'workspaceId' | 'items'>>,
  ): DailyEngineeringReportDTO | null {
    const cur = this.getDailyEngineeringReport(id);
    if (!cur) return null;
    this.db
      .prepare(
        `UPDATE daily_engineering_reports
         SET status = ?, repos_inspected = ?, issues_discovered = ?, issues_created = ?,
             bugs_fixed = ?, features_implemented = ?, tests_executed = ?, tests_passed = ?,
             tests_failed = ?, commits_created = ?, commits_pushed = ?, commits_verified = ?,
             repos_updated_json = ?, security_findings_json = ?, pending_work_json = ?,
             failed_operations_json = ?, summary_markdown = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        patch.reposInspected ?? cur.reposInspected,
        patch.issuesDiscovered ?? cur.issuesDiscovered,
        patch.issuesCreated ?? cur.issuesCreated,
        patch.bugsFixed ?? cur.bugsFixed,
        patch.featuresImplemented ?? cur.featuresImplemented,
        patch.testsExecuted ?? cur.testsExecuted,
        patch.testsPassed ?? cur.testsPassed,
        patch.testsFailed ?? cur.testsFailed,
        patch.commitsCreated ?? cur.commitsCreated,
        patch.commitsPushed ?? cur.commitsPushed,
        patch.commitsVerified ?? cur.commitsVerified,
        JSON.stringify(patch.reposUpdated ?? cur.reposUpdated),
        JSON.stringify(patch.securityFindings ?? cur.securityFindings),
        JSON.stringify(patch.pendingWork ?? cur.pendingWork),
        JSON.stringify(patch.failedOperations ?? cur.failedOperations),
        patch.summaryMarkdown ?? cur.summaryMarkdown,
        patch.completedAt !== undefined ? patch.completedAt : cur.completedAt,
        id,
      );
    return this.getDailyEngineeringReport(id);
  }

  getDailyEngineeringReport(id: string): DailyEngineeringReportDTO | null {
    const r = this.db
      .prepare('SELECT * FROM daily_engineering_reports WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapDailyEngineeringReportRow(r) : null;
  }

  listDailyEngineeringReports(
    workspaceId: string,
  ): DailyEngineeringReportDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM daily_engineering_reports WHERE workspace_id = ? ORDER BY started_at DESC LIMIT 30',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDailyEngineeringReportRow(r));
  }

  private mapDailyEngineeringReportRow(
    r: Record<string, unknown>,
  ): DailyEngineeringReportDTO {
    const id = String(r.id);
    const itemsRows = this.db
      .prepare(
        'SELECT * FROM daily_commit_items WHERE report_id = ? ORDER BY created_at ASC',
      )
      .all(id) as Array<Record<string, unknown>>;

    return {
      id,
      workspaceId: String(r.workspace_id),
      runDateIst: String(r.run_date_ist),
      status: String(r.status) as DailyEngineeringReportDTO['status'],
      triggerType: String(
        r.trigger_type,
      ) as DailyEngineeringReportDTO['triggerType'],
      targetCommits: Number(r.target_commits ?? 10),
      reposInspected: Number(r.repos_inspected ?? 0),
      issuesDiscovered: Number(r.issues_discovered ?? 0),
      issuesCreated: Number(r.issues_created ?? 0),
      bugsFixed: Number(r.bugs_fixed ?? 0),
      featuresImplemented: Number(r.features_implemented ?? 0),
      testsExecuted: Number(r.tests_executed ?? 0),
      testsPassed: Number(r.tests_passed ?? 0),
      testsFailed: Number(r.tests_failed ?? 0),
      commitsCreated: Number(r.commits_created ?? 0),
      commitsPushed: Number(r.commits_pushed ?? 0),
      commitsVerified: Number(r.commits_verified ?? 0),
      reposUpdated: parseJson<string[]>(String(r.repos_updated_json), []),
      securityFindings: parseJson<string[]>(
        String(r.security_findings_json),
        [],
      ),
      pendingWork: parseJson<string[]>(String(r.pending_work_json), []),
      failedOperations: parseJson<string[]>(
        String(r.failed_operations_json),
        [],
      ),
      summaryMarkdown: String(r.summary_markdown ?? ''),
      startedAt: String(r.started_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
      items: itemsRows.map((i) => this.mapDailyCommitItemRow(i)),
    };
  }

  createDailyCommitItem(params: {
    reportId: string;
    workspaceId: string;
    repoFullName: string;
    title: string;
    category: IssueCategory;
    priority: DailyCommitItemDTO['priority'];
    assignedAgent: string;
    issueNumber?: number | null;
    issueUrl?: string | null;
    branchName?: string | null;
    stage?: DailyCommitStage;
  }): DailyCommitItemDTO {
    const id = newId('dci');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO daily_commit_items
         (id, report_id, workspace_id, repo_full_name, title, category, priority, assigned_agent, issue_number, issue_url, branch_name, stage, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.reportId,
        params.workspaceId,
        params.repoFullName,
        params.title,
        params.category,
        params.priority,
        params.assignedAgent,
        params.issueNumber ?? null,
        params.issueUrl ?? null,
        params.branchName ?? null,
        params.stage ?? 'identified',
        ts,
        ts,
      );
    return this.getDailyCommitItem(id)!;
  }

  updateDailyCommitItem(
    id: string,
    patch: Partial<
      Omit<DailyCommitItemDTO, 'id' | 'reportId' | 'workspaceId' | 'createdAt'>
    >,
  ): DailyCommitItemDTO | null {
    const cur = this.getDailyCommitItem(id);
    if (!cur) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE daily_commit_items
         SET issue_number = ?, issue_url = ?, branch_name = ?, stage = ?,
             commit_sha = ?, commit_url = ?, files_changed_json = ?, test_output = ?, error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.issueNumber !== undefined ? patch.issueNumber : cur.issueNumber,
        patch.issueUrl !== undefined ? patch.issueUrl : cur.issueUrl,
        patch.branchName !== undefined ? patch.branchName : cur.branchName,
        patch.stage ?? cur.stage,
        patch.commitSha !== undefined ? patch.commitSha : cur.commitSha,
        patch.commitUrl !== undefined ? patch.commitUrl : cur.commitUrl,
        JSON.stringify(patch.filesChanged ?? cur.filesChanged),
        patch.testOutput ?? cur.testOutput,
        patch.error !== undefined ? patch.error : cur.error,
        ts,
        id,
      );
    return this.getDailyCommitItem(id);
  }

  getDailyCommitItem(id: string): DailyCommitItemDTO | null {
    const r = this.db
      .prepare('SELECT * FROM daily_commit_items WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapDailyCommitItemRow(r) : null;
  }

  private mapDailyCommitItemRow(r: Record<string, unknown>): DailyCommitItemDTO {
    return {
      id: String(r.id),
      reportId: String(r.report_id),
      workspaceId: String(r.workspace_id),
      repoFullName: String(r.repo_full_name),
      title: String(r.title),
      category: String(r.category) as IssueCategory,
      priority: String(r.priority) as DailyCommitItemDTO['priority'],
      assignedAgent: String(r.assigned_agent),
      issueNumber: r.issue_number !== null ? Number(r.issue_number) : null,
      issueUrl: r.issue_url ? String(r.issue_url) : null,
      branchName: r.branch_name ? String(r.branch_name) : null,
      stage: String(r.stage) as DailyCommitStage,
      commitSha: r.commit_sha ? String(r.commit_sha) : null,
      commitUrl: r.commit_url ? String(r.commit_url) : null,
      filesChanged: parseJson<string[]>(String(r.files_changed_json), []),
      testOutput: String(r.test_output ?? ''),
      error: r.error ? String(r.error) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  recordAgentEvaluation(params: {
    workspaceId: string;
    reportId?: string | null;
    agent: string;
    taskTitle: string;
    score: number;
    grade: string;
    guardrailsOk: boolean;
    testsPassed: boolean | null;
    shipped: boolean;
    tokensTotal: number;
    reasons: string[];
  }): void {
    this.db
      .prepare(
        `INSERT INTO agent_evaluations
         (id, workspace_id, report_id, agent, task_title, score, grade, guardrails_ok, tests_passed, shipped, tokens_total, reasons_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId('eval'),
        params.workspaceId,
        params.reportId ?? null,
        params.agent,
        params.taskTitle,
        params.score,
        params.grade,
        params.guardrailsOk ? 1 : 0,
        params.testsPassed === null ? null : params.testsPassed ? 1 : 0,
        params.shipped ? 1 : 0,
        params.tokensTotal,
        JSON.stringify(params.reasons),
        nowIso(),
      );
  }

  listAgentEvaluations(
    workspaceId: string,
    limit = 50,
  ): Array<{
    agent: string;
    taskTitle: string;
    score: number;
    grade: string;
    guardrailsOk: boolean;
    testsPassed: boolean | null;
    shipped: boolean;
    tokensTotal: number;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare(
        'SELECT * FROM agent_evaluations WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(workspaceId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      agent: String(r.agent),
      taskTitle: String(r.task_title),
      score: Number(r.score),
      grade: String(r.grade),
      guardrailsOk: Number(r.guardrails_ok) === 1,
      testsPassed:
        r.tests_passed === null ? null : Number(r.tests_passed) === 1,
      shipped: Number(r.shipped) === 1,
      tokensTotal: Number(r.tokens_total),
      createdAt: String(r.created_at),
    }));
  }

  enqueueJob(params: {
    workspaceId: string;
    jobType: string;
    payload?: Record<string, unknown>;
    maxAttempts?: number;
    nextRunAt?: string;
  }): JobQueueItemDTO {
    const id = newId('job');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO job_queue (id, workspace_id, job_type, payload_json, status, attempts, max_attempts, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.jobType,
        JSON.stringify(params.payload ?? {}),
        params.maxAttempts ?? 3,
        params.nextRunAt ?? ts,
        ts,
        ts,
      );
    return this.getJob(id)!;
  }

  getJob(id: string): JobQueueItemDTO | null {
    const r = this.db
      .prepare('SELECT * FROM job_queue WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapJobRow(r) : null;
  }

  claimNextQueuedJob(workerId: string): JobQueueItemDTO | null {
    const now = nowIso();
    const row = this.db
      .prepare(
        `SELECT * FROM job_queue WHERE status = 'queued' AND next_run_at <= ? ORDER BY created_at ASC LIMIT 1`,
      )
      .get(now) as Record<string, unknown> | undefined;
    if (!row) return null;
    const res = this.db
      .prepare(
        `UPDATE job_queue SET status = 'running', attempts = attempts + 1, locked_by = ?, updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
      .run(workerId, now, String(row.id));
    if (res.changes === 0) return null;
    return this.getJob(String(row.id));
  }

  updateJobStatus(
    id: string,
    patch: Partial<{
      status: JobQueueItemDTO['status'];
      nextRunAt: string;
      lockedBy: string | null;
      error: string | null;
    }>,
  ): JobQueueItemDTO | null {
    const cur = this.getJob(id);
    if (!cur) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE job_queue SET status = ?, next_run_at = ?, locked_by = ?, error = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        patch.nextRunAt ?? cur.nextRunAt,
        patch.lockedBy !== undefined ? patch.lockedBy : cur.lockedBy,
        patch.error !== undefined ? patch.error : cur.error,
        ts,
        id,
      );
    return this.getJob(id);
  }

  listJobs(workspaceId: string): JobQueueItemDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM job_queue WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapJobRow(r));
  }

  private mapJobRow(r: Record<string, unknown>): JobQueueItemDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      jobType: String(r.job_type),
      payload: parseJson<Record<string, unknown>>(String(r.payload_json), {}),
      status: String(r.status) as JobQueueItemDTO['status'],
      attempts: Number(r.attempts ?? 0),
      maxAttempts: Number(r.max_attempts ?? 3),
      nextRunAt: String(r.next_run_at),
      lockedBy: r.locked_by ? String(r.locked_by) : null,
      error: r.error ? String(r.error) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  retryJob(id: string): JobQueueItemDTO | null {
    const cur = this.getJob(id);
    if (!cur) return null;
    return this.updateJobStatus(id, {
      status: 'queued',
      lockedBy: null,
      nextRunAt: nowIso(),
    });
  }

  // ── Global Autonomous Problem Discovery & Research Sources ──────────────────
  ensureResearchSources(workspaceId: string): void {
    const existing = this.listResearchSources(workspaceId);
    const names = new Set(existing.map((s) => s.name));
    const defaults: Array<{
      name: string;
      sourceType: ResearchSourceDTO['sourceType'];
      endpointUrl: string;
    }> = [
      {
        name: 'GitHub Trending DevTools',
        sourceType: 'github_api',
        endpointUrl:
          'https://api.github.com/search/repositories?q=stars:>120+topic:developer-tools&sort=updated&per_page=8',
      },
      {
        name: 'GitHub Open Engineering Issues',
        sourceType: 'github_issues',
        endpointUrl:
          'https://api.github.com/search/issues?q=is:issue+is:open+label:bug+stars:>200&sort=created&per_page=8',
      },
      {
        name: 'Hacker News Ask HN Problems',
        sourceType: 'hn_algolia',
        endpointUrl:
          'https://hn.algolia.com/api/v1/search_by_date?tags=ask_hn&hitsPerPage=10',
      },
      {
        name: 'ArXiv Software & AI Research',
        sourceType: 'arxiv_atom',
        endpointUrl:
          'https://export.arxiv.org/api/query?search_query=cat:cs.SE+OR+cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=8',
      },
      {
        name: 'Dev.to Technical Discussions',
        sourceType: 'devto_api',
        endpointUrl: 'https://dev.to/api/articles?top=7&per_page=8',
      },
    ];
    const ts = nowIso();
    for (const d of defaults) {
      if (!names.has(d.name)) {
        this.db
          .prepare(
            `INSERT INTO research_sources
             (id, workspace_id, name, source_type, endpoint_url, enabled, scan_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, 'never', ?, ?)`,
          )
          .run(newId('src'), workspaceId, d.name, d.sourceType, d.endpointUrl, ts, ts);
      }
    }
  }

  listResearchSources(workspaceId: string): ResearchSourceDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM research_sources WHERE workspace_id = ? ORDER BY name ASC')
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      sourceType: String(r.source_type) as ResearchSourceDTO['sourceType'],
      endpointUrl: String(r.endpoint_url),
      enabled: Boolean(r.enabled),
      lastScannedAt: r.last_scanned_at ? String(r.last_scanned_at) : null,
      scanStatus: String(r.scan_status) as ResearchSourceDTO['scanStatus'],
      lastError: r.last_error ? String(r.last_error) : null,
      itemsDiscovered: Number(r.items_discovered ?? 0),
      consecutiveFailures: Number(r.consecutive_failures ?? 0),
      retryAfter: r.retry_after ? String(r.retry_after) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  updateResearchSourceScan(
    id: string,
    patch: {
      scanStatus: ResearchSourceDTO['scanStatus'];
      lastScannedAt: string;
      lastError?: string | null;
      itemsDiscoveredDelta?: number;
      consecutiveFailures?: number;
      retryAfter?: string | null;
    },
  ): void {
    const cur = this.db
      .prepare('SELECT items_discovered FROM research_sources WHERE id = ?')
      .get(id) as { items_discovered?: number } | undefined;
    if (!cur) return;
    this.db
      .prepare(
        `UPDATE research_sources
         SET scan_status = ?, last_scanned_at = ?, last_error = ?,
             items_discovered = ?, consecutive_failures = ?, retry_after = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.scanStatus,
        patch.lastScannedAt,
        patch.lastError ?? null,
        Number(cur.items_discovered ?? 0) + (patch.itemsDiscoveredDelta ?? 0),
        patch.consecutiveFailures ?? 0,
        patch.retryAfter ?? null,
        nowIso(),
        id,
      );
  }

  createDiscoveredProblem(params: {
    workspaceId: string;
    sourceId: string | null;
    sourceName: string;
    sourceUrl: string;
    domain: string;
    title: string;
    description: string;
    evidenceSummary: string;
    classification: ProblemClassification;
    affectedUsers: string;
    targetAudience: string;
    existingSolutions: string;
    limitations: string;
    requiredTechnologies: string[];
    feasibilityScore: number;
    impactScore: number;
    complexityScore: number;
    securityRiskScore: number;
    overallScore: number;
    decision: SolutionDecisionType;
    recommendedLanguage: DiscoveredProblemDTO['recommendedLanguage'];
    decisionRationale: string;
    status: DiscoveredProblemDTO['status'];
  }): DiscoveredProblemDTO {
    const id = newId('prob');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO discovered_problems
         (id, workspace_id, source_id, source_name, source_url, domain, title, description, evidence_summary,
          classification, affected_users, target_audience, existing_solutions, limitations, required_technologies_json,
          feasibility_score, impact_score, complexity_score, security_risk_score, overall_score,
          decision, recommended_language, decision_rationale, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.workspaceId,
        params.sourceId,
        params.sourceName,
        params.sourceUrl,
        params.domain,
        params.title,
        params.description,
        params.evidenceSummary,
        params.classification,
        params.affectedUsers,
        params.targetAudience,
        params.existingSolutions,
        params.limitations,
        JSON.stringify(params.requiredTechnologies),
        params.feasibilityScore,
        params.impactScore,
        params.complexityScore,
        params.securityRiskScore,
        params.overallScore,
        params.decision,
        params.recommendedLanguage,
        params.decisionRationale,
        params.status,
        ts,
        ts,
      );
    return this.getDiscoveredProblem(id)!;
  }

  getDiscoveredProblem(id: string): DiscoveredProblemDTO | null {
    const r = this.db
      .prepare('SELECT * FROM discovered_problems WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapProblemRow(r) : null;
  }

  listDiscoveredProblems(workspaceId: string): DiscoveredProblemDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM discovered_problems WHERE workspace_id = ? ORDER BY overall_score DESC, created_at DESC LIMIT 80',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProblemRow(r));
  }

  updateDiscoveredProblem(
    id: string,
    patch: Partial<{
      status: DiscoveredProblemDTO['status'];
      linkedAppId: string | null;
      linkedIssueUrl: string | null;
      classification: ProblemClassification;
      decision: SolutionDecisionType;
    }>,
  ): DiscoveredProblemDTO | null {
    const cur = this.getDiscoveredProblem(id);
    if (!cur) return null;
    this.db
      .prepare(
        `UPDATE discovered_problems
         SET status = ?, linked_app_id = ?, linked_issue_url = ?, classification = ?, decision = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        patch.linkedAppId !== undefined ? patch.linkedAppId : cur.linkedAppId,
        patch.linkedIssueUrl !== undefined
          ? patch.linkedIssueUrl
          : cur.linkedIssueUrl,
        patch.classification ?? cur.classification,
        patch.decision ?? cur.decision,
        nowIso(),
        id,
      );
    return this.getDiscoveredProblem(id);
  }

  private mapProblemRow(r: Record<string, unknown>): DiscoveredProblemDTO {
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      sourceId: r.source_id ? String(r.source_id) : null,
      sourceName: String(r.source_name),
      sourceUrl: String(r.source_url),
      domain: String(r.domain),
      title: String(r.title),
      description: String(r.description),
      evidenceSummary: String(r.evidence_summary ?? ''),
      classification: String(r.classification) as ProblemClassification,
      affectedUsers: String(r.affected_users ?? ''),
      targetAudience: String(r.target_audience ?? ''),
      existingSolutions: String(r.existing_solutions ?? ''),
      limitations: String(r.limitations ?? ''),
      requiredTechnologies: parseJson<string[]>(
        String(r.required_technologies_json),
        [],
      ),
      feasibilityScore: Number(r.feasibility_score ?? 0),
      impactScore: Number(r.impact_score ?? 0),
      complexityScore: Number(r.complexity_score ?? 0),
      securityRiskScore: Number(r.security_risk_score ?? 0),
      overallScore: Number(r.overall_score ?? 0),
      decision: String(r.decision) as SolutionDecisionType,
      recommendedLanguage: String(
        r.recommended_language || 'nodejs',
      ) as DiscoveredProblemDTO['recommendedLanguage'],
      decisionRationale: String(r.decision_rationale ?? ''),
      status: String(r.status) as DiscoveredProblemDTO['status'],
      linkedAppId: r.linked_app_id ? String(r.linked_app_id) : null,
      linkedIssueUrl: r.linked_issue_url ? String(r.linked_issue_url) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // ── Pull Requests & Deployment Targets ──────────────────────────────────────
  upsertPullRequestRecord(params: {
    workspaceId: string;
    repoFullName: string;
    prNumber: number;
    branchName: string;
    headSha: string;
    title: string;
    htmlUrl: string;
    state: PullRequestRecordDTO['state'];
    checksPassed: boolean;
    merged: boolean;
    mergeCommitSha?: string | null;
    issueNumber?: number | null;
  }): PullRequestRecordDTO {
    const existing = this.db
      .prepare(
        'SELECT id, created_at FROM pull_request_records WHERE repo_full_name = ? AND pr_number = ?',
      )
      .get(params.repoFullName, params.prNumber) as
      | { id: string; created_at: string }
      | undefined;
    const ts = nowIso();
    const id = existing?.id || newId('pr');
    if (existing) {
      this.db
        .prepare(
          `UPDATE pull_request_records
           SET branch_name = ?, head_sha = ?, title = ?, html_url = ?, state = ?,
               checks_passed = ?, merged = ?, merge_commit_sha = ?, issue_number = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.branchName,
          params.headSha,
          params.title,
          params.htmlUrl,
          params.state,
          params.checksPassed ? 1 : 0,
          params.merged ? 1 : 0,
          params.mergeCommitSha ?? null,
          params.issueNumber ?? null,
          ts,
          id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO pull_request_records
           (id, workspace_id, repo_full_name, pr_number, branch_name, head_sha, title, html_url, state, checks_passed, merged, merge_commit_sha, issue_number, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.workspaceId,
          params.repoFullName,
          params.prNumber,
          params.branchName,
          params.headSha,
          params.title,
          params.htmlUrl,
          params.state,
          params.checksPassed ? 1 : 0,
          params.merged ? 1 : 0,
          params.mergeCommitSha ?? null,
          params.issueNumber ?? null,
          ts,
          ts,
        );
    }
    const row = this.db
      .prepare('SELECT * FROM pull_request_records WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      repoFullName: String(row.repo_full_name),
      prNumber: Number(row.pr_number),
      branchName: String(row.branch_name),
      headSha: String(row.head_sha),
      title: String(row.title),
      htmlUrl: String(row.html_url),
      state: String(row.state) as PullRequestRecordDTO['state'],
      checksPassed: Boolean(row.checks_passed),
      merged: Boolean(row.merged),
      mergeCommitSha: row.merge_commit_sha ? String(row.merge_commit_sha) : null,
      issueNumber: row.issue_number !== null ? Number(row.issue_number) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listPullRequestRecords(workspaceId: string): PullRequestRecordDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM pull_request_records WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 50',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      repoFullName: String(row.repo_full_name),
      prNumber: Number(row.pr_number),
      branchName: String(row.branch_name),
      headSha: String(row.head_sha),
      title: String(row.title),
      htmlUrl: String(row.html_url),
      state: String(row.state) as PullRequestRecordDTO['state'],
      checksPassed: Boolean(row.checks_passed),
      merged: Boolean(row.merged),
      mergeCommitSha: row.merge_commit_sha ? String(row.merge_commit_sha) : null,
      issueNumber: row.issue_number !== null ? Number(row.issue_number) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  upsertDeploymentTarget(params: {
    workspaceId: string;
    applicationId: string;
    provider: DeploymentTargetDTO['provider'];
    status: DeploymentTargetDTO['status'];
    liveUrl?: string | null;
    healthHttpStatus?: number | null;
    healthLatencyMs?: number | null;
    note?: string;
    lastCheckedAt?: string | null;
  }): DeploymentTargetDTO {
    const existing = this.db
      .prepare(
        'SELECT id, created_at FROM deployment_targets WHERE application_id = ? AND provider = ?',
      )
      .get(params.applicationId, params.provider) as
      | { id: string; created_at: string }
      | undefined;
    const ts = nowIso();
    const id = existing?.id || newId('dep');
    if (existing) {
      this.db
        .prepare(
          `UPDATE deployment_targets
           SET status = ?, live_url = ?, health_http_status = ?, health_latency_ms = ?, note = ?, last_checked_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.status,
          params.liveUrl ?? null,
          params.healthHttpStatus ?? null,
          params.healthLatencyMs ?? null,
          params.note ?? '',
          params.lastCheckedAt ?? ts,
          ts,
          id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO deployment_targets
           (id, workspace_id, application_id, provider, status, live_url, health_http_status, health_latency_ms, note, last_checked_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.workspaceId,
          params.applicationId,
          params.provider,
          params.status,
          params.liveUrl ?? null,
          params.healthHttpStatus ?? null,
          params.healthLatencyMs ?? null,
          params.note ?? '',
          params.lastCheckedAt ?? ts,
          ts,
          ts,
        );
    }
    const row = this.db
      .prepare('SELECT * FROM deployment_targets WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      applicationId: String(row.application_id),
      provider: String(row.provider) as DeploymentTargetDTO['provider'],
      status: String(row.status) as DeploymentTargetDTO['status'],
      liveUrl: row.live_url ? String(row.live_url) : null,
      healthHttpStatus:
        row.health_http_status !== null ? Number(row.health_http_status) : null,
      healthLatencyMs:
        row.health_latency_ms !== null ? Number(row.health_latency_ms) : null,
      note: String(row.note ?? ''),
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listDeploymentTargets(workspaceId: string): DeploymentTargetDTO[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM deployment_targets WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      applicationId: String(row.application_id),
      provider: String(row.provider) as DeploymentTargetDTO['provider'],
      status: String(row.status) as DeploymentTargetDTO['status'],
      liveUrl: row.live_url ? String(row.live_url) : null,
      healthHttpStatus:
        row.health_http_status !== null ? Number(row.health_http_status) : null,
      healthLatencyMs:
        row.health_latency_ms !== null ? Number(row.health_latency_ms) : null,
      note: String(row.note ?? ''),
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }
  // ── Encrypted operator-state vault snapshot ─────────────────────────────
  // Raw-row export/import for the tables behind Memory / Cognitive /
  // ThinkSpace / Growth. Workspace ids are random per DB reset and
  // application ids change when disk rehydration recreates rows, so the
  // snapshot stores a workspace placeholder and application slugs, then
  // remaps both on import. Provider configs/secrets are never included.
  exportOperatorState(tombstones: OperatorStateTombstone[] = []): OperatorStateTables {
    const appSlug = new Map<string, string>();
    for (const row of this.db
      .prepare('SELECT id, slug FROM generated_applications')
      .all() as Array<Record<string, unknown>>) {
      appSlug.set(String(row.id), String(row.slug));
    }
    const tables: OperatorStateTables['tables'] = {};
    for (const table of OPERATOR_STATE_TABLES) {
      const rows = this.db.prepare(`SELECT * FROM ${table}`).all() as Array<
        Record<string, unknown>
      >;
      tables[table] = rows.map((row) => {
        const out: Record<string, unknown> = { ...row };
        if ('workspace_id' in out) out.workspace_id = '__workspace__';
        if (table === 'memory_nodes') out.embedding_json = null;
        if (table === 'growth_assets') out.file_path = null;
        if ('application_id' in out) {
          out.application_slug = appSlug.get(String(out.application_id)) ?? null;
          delete out.application_id;
        }
        if (table === 'thinkspace_lab_sessions') out.converted_app_id = null;
        return out;
      }).filter(
        (row) => !('application_slug' in row) || row.application_slug !== null,
      );
    }
    return { tables, tombstones };
  }

  importOperatorState(state: OperatorStateTables): { imported: number; skipped: number; deleted: number } {
    const workspaceId = this.listWorkspaces()[0]?.id;
    if (!workspaceId) return { imported: 0, skipped: 0, deleted: 0 };
    const appBySlug = new Map<string, string>();
    for (const app of this.listApplications(workspaceId)) appBySlug.set(app.slug, app.id);

    // A fresh DB seeds a starter ThinkSpace with random ids. If the
    // snapshot carries its own canvases, drop local starter-only canvases
    // that are not in the snapshot instead of duplicating the seed.
    const snapshotThinkIds = new Set(
      (state.tables.thinkspaces ?? []).map((r) => String(r.id)),
    );
    if (snapshotThinkIds.size > 0) {
      for (const ts of this.listThinkSpaces(workspaceId)) {
        if (snapshotThinkIds.has(ts.id)) continue;
        const graph = this.getThinkSpaceGraph(ts.id);
        const starterOnly =
          graph !== null &&
          graph.nodes.length > 0 &&
          graph.nodes.every((n) => n.metadata?.starter === true);
        if (starterOnly) this.deleteThinkSpace(ts.id);
      }
    }

    let imported = 0;
    let skipped = 0;
    let deleted = 0;
    const tombstoneByKey = new Map(
      state.tombstones.map((t) => [`${t.table}:${t.id}`, t.deletedAt]),
    );
    const rowTime = (row: Record<string, unknown>): string =>
      String(row.updated_at ?? row.captured_at ?? row.created_at ?? '');

    this.db.exec('BEGIN');
    try {
      for (const table of OPERATOR_STATE_TABLES) {
        const columns = (
          this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<Record<string, unknown>>
        ).map((r) => String(r.name));
        for (const raw of state.tables[table] ?? []) {
          const row: Record<string, unknown> = { ...raw };
          const tombstonedAt = tombstoneByKey.get(`${table}:${String(row.id)}`);
          if (tombstonedAt && tombstonedAt >= rowTime(row)) {
            skipped++;
            continue;
          }
          if ('workspace_id' in row) row.workspace_id = workspaceId;
          if ('application_slug' in row) {
            const appId = appBySlug.get(String(row.application_slug));
            delete row.application_slug;
            if (!appId) {
              skipped++;
              continue;
            }
            row.application_id = appId;
          }
          const cols = columns.filter((c) => c in row);
          if (!cols.includes('id')) {
            skipped++;
            continue;
          }
          if (table === 'growth_profiles') {
            this.db
              .prepare('DELETE FROM growth_profiles WHERE application_id = ? AND id != ?')
              .run(String(row.application_id), String(row.id));
          }
          const updates = cols
            .filter((c) => c !== 'id')
            .map((c) => `${c} = excluded.${c}`)
            .join(', ');
          try {
            this.db
              .prepare(
                `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
                  `ON CONFLICT(id) DO UPDATE SET ${updates}`,
              )
              .run(...cols.map((c) => (row[c] ?? null) as never));
            imported++;
          } catch {
            skipped++;
          }
        }
      }
      for (const tombstone of [...state.tombstones].reverse()) {
        if (!OPERATOR_STATE_TABLES.includes(tombstone.table)) continue;
        const existing = this.db
          .prepare(`SELECT * FROM ${tombstone.table} WHERE id = ?`)
          .get(tombstone.id) as Record<string, unknown> | undefined;
        if (existing && rowTime(existing) > tombstone.deletedAt) continue;
        deleted += Number(
          this.db
            .prepare(`DELETE FROM ${tombstone.table} WHERE id = ?`)
            .run(tombstone.id).changes,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    // Fresh DBs seed a starter canvas with random ids; merging a vault
    // snapshot with local state can leave two identical starter-only
    // canvases. Keep the oldest, drop later seed duplicates.
    const starterCanvases = this.listThinkSpaces(workspaceId)
      .filter((ts) => {
        const graph = this.getThinkSpaceGraph(ts.id);
        return (
          graph !== null &&
          graph.nodes.length > 0 &&
          graph.nodes.every((n) => n.metadata?.starter === true)
        );
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const duplicate of starterCanvases.slice(1)) {
      deleted += Number(this.deleteThinkSpace(duplicate.id));
    }
    return { imported, skipped, deleted };
  }


}
