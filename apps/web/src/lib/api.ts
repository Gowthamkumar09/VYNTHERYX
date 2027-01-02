import type {
  AgentDefinitionDTO,
  BotRepositoryDTO,
  BugReportDTO,
  CognitiveDepth,
  CognitiveMode,
  CognitiveSessionDTO,
  CognitiveStepDTO,
  CreateAgentInput,
  CreateApplicationInput,
  CreateGithubIssueInput,
  CreateMemoryInput,
  CreateOrchestrationInput,
  CreateProviderInput,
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
  GrowthProfileDTO,
  MemoryNodeDTO,
  ModularAgentManifestDTO,
  OrchestrationRunDTO,
  ProviderDTO,
  PullRequestRecordDTO,
  ResearchSourceDTO,
  SchedulerRunDTO,
  ThinkSpaceDTO,
  ThinkSpaceEdgeDTO,
  ThinkSpaceEdgeType,
  ThinkSpaceLabSessionDTO,
  ThinkSpaceNodeDTO,
  ThinkSpaceNodeType,
  ToolDescriptorDTO,
  UpdateWorkspaceSettingsInput,
  WorkspaceDTO,
  WorkspaceSettingsDTO,
} from '@vyntheryx/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** True when the API rejected the request for missing/invalid auth. */
export function isAuthError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

/**
 * Operator auth: the token is exchanged once for an httpOnly cookie
 * (POST /api/v1/auth/session) and never stored in JS-readable storage.
 * Only a boolean session marker lives in localStorage (survives
 * refresh/browser restart like the 30-day cookie). Any legacy
 * localStorage token from older builds is purged on sight.
 */
const SESSION_MARKER_KEY = 'vyntheryx_operator_session';
const LEGACY_TOKEN_KEY = 'vyntheryx_api_token';
let operatorSession = false;

function purgeLegacyToken(): void {
  try {
    globalThis.localStorage?.removeItem(LEGACY_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export function hasOperatorSession(): boolean {
  if (operatorSession) return true;
  try {
    return globalThis.localStorage?.getItem(SESSION_MARKER_KEY) === '1';
  } catch {
    return false;
  }
}

/** Back-compat: token is no longer readable from JS. Always ''. */
export function getApiToken(): string {
  purgeLegacyToken();
  return '';
}

export async function setApiToken(token: string): Promise<boolean> {
  purgeLegacyToken();
  const trimmed = token.trim();
  if (!trimmed) return false;
  try {
    const res = await fetch('/api/v1/auth/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: trimmed }),
    });
    operatorSession = res.ok;
    try {
      if (res.ok) globalThis.localStorage?.setItem(SESSION_MARKER_KEY, '1');
      else globalThis.localStorage?.removeItem(SESSION_MARKER_KEY);
    } catch { /* ignore */ }
    return res.ok;
  } catch {
    operatorSession = false;
    return false;
  }
}

export async function clearApiToken(): Promise<void> {
  purgeLegacyToken();
  operatorSession = false;
  try {
    globalThis.localStorage?.removeItem(SESSION_MARKER_KEY);
  } catch { /* ignore */ }
  try {
    await fetch('/api/v1/auth/session', {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch { /* ignore */ }
}

function authHeaders(): Record<string, string> {
  // Cookie carries auth; custom header is the CSRF guard for writes.
  return { 'X-VYNTHERYX-Operator': '1' };
}

export interface ApiRequestInit extends RequestInit {
  /** Abort the request after this many ms. Default 30s. */
  timeoutMs?: number;
}

export async function request<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const { timeoutMs = 30_000, signal: callerSignal, ...rest } = init ?? {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      credentials: 'same-origin',
      signal: controller.signal,
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders(),
        ...(rest.headers ?? {}),
      },
    });
  } catch (error) {
    if (controller.signal.aborted && !callerSignal?.aborted) {
      throw new ApiError(
        `Request to ${path} timed out after ${Math.round(timeoutMs / 1000)}s. ` +
          'The server may still be waking up — try again.',
        0,
        'timeout',
      );
    }
    throw new ApiError(
      error instanceof Error ? error.message : 'Network request failed',
      0,
      'network',
    );
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }
  if (!res.ok) {
    throw new ApiError(
      String(json.error || res.statusText || 'API request failed'),
      res.status,
      json.code ? String(json.code) : undefined,
    );
  }
  return json as T;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  timestamp: string;
  environment?: string;
  schedulerEnabled?: boolean;
  hasConfiguredProvider: boolean;
  providerCount: number;
  toolsCount: number;
}

/** Repo-committed history (reports/daily etc.) — survives host restarts. */
export interface PersistedDailyReport {
  date: string;
  path: string;
  runs: number;
  latestRunAt: string | null;
  issuesDiscovered: number;
  issuesCreated: number;
  testsPassed: number;
  testsFailed: number;
  commitsCreated: number;
  commitsPushed: number;
  commitsVerified: number;
  targetCommits: number | null;
  latestCommitsVerified: number | null;
  latestCommitsCreated: number | null;
  latestCommitsPushed: number | null;
  sweepClean: number | null;
  sweepTotal: number | null;
  source: 'reports/daily';
}

export interface PersistedAgentSweep {
  slug: string;
  name: string;
  ok: number;
  fail: number;
  runs: number;
  avgLatencyMs: number;
  lastDate: string | null;
  source: string;
}

export interface PersistedStats {
  dailyReportDays: number;
  latestDailyReportDate: string | null;
  applicationsOnDisk: number;
  generatedReposPublished: number;
  mlAttemptsLogged: number;
  dailyReports: PersistedDailyReport[];
  latestDailyReport: PersistedDailyReport | null;
  totalIssuesDiscovered: number;
  totalTestsPassed: number;
  totalTestsFailed: number;
  totalCommitsVerified: number;
  agentSweep: PersistedAgentSweep[];
  sweepRuns: number;
  sweepSource: string;
  note: string;
}

export interface WorkspaceMetricsResponse {
  workspace: WorkspaceDTO;
  metrics: {
    cognitiveSessions: number;
    cognitiveSteps: number;
    memoryNodes: number;
    thinkspaces: number;
    thinkspaceNodes: number;
    agents: number;
    orchestrationRuns: number;
    activeMissions: number;
    completedRuns: number;
    runningAgents: number;
    totalApplications: number;
    successfulBuilds: number;
    deployedApplications: number;
    detectedBugs: number;
    resolvedBugs: number;
    discoveredProblems?: number;
    verifiedOpportunities?: number;
    openPullRequests?: number;
    deadLetterJobs?: number;
    languageDistribution?: Record<string, number>;
    totalTokens: number;
  };
  events: ExecutionEventDTO[];
  reports: EngineeringReportDTO[];
  persisted?: PersistedStats;
  schedule: {
    timezone: string;
    currentIstTime: string;
    enabled: boolean;
    scheduledTimeIst: string;
    nextExecutionIst: string;
    isLockedRunning: boolean;
    workerStatus?: string;
    jobs?: unknown[];
    hostingNotice: string;
    runs: SchedulerRunDTO[];
  };
}

export interface GithubStatusResponse {
  configuredOwner: string;
  configuredRepo: string;
  hasGithubToken: boolean;
  localGitInitialized: boolean;
  currentBranch: string | null;
  localCommits: Array<{
    sha: string;
    message: string;
    author: string;
    date: string;
  }>;
  remoteConnected: boolean;
  remoteMessage: string;
  remoteStats?: {
    stars: number;
    forks: number;
    watchers: number;
    openIssues: number;
    htmlUrl: string;
    defaultBranch: string;
  };
  structureReady: {
    applicationsDir: boolean;
    reportsDir: boolean;
    documentationDir: boolean;
    bugReportsDir: boolean;
    issueTemplatesDir: boolean;
  };
}

export const api = {
  // Public endpoint (no token needed). Longer timeout: free hosts can
  // take ~50s to wake from sleep on the first request.
  health: () => request<HealthResponse>('/api/v1/health', { timeoutMs: 65_000 }),
  listTools: () => request<{ tools: ToolDescriptorDTO[] }>('/api/v1/tools'),

  // Workspaces & Settings
  listWorkspaces: () =>
    request<{ workspaces: WorkspaceDTO[] }>('/api/v1/workspaces'),
  createWorkspace: (input: { name: string; description?: string }) =>
    request<{ workspace: WorkspaceDTO }>('/api/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getWorkspaceMetrics: (workspaceId: string) =>
    request<WorkspaceMetricsResponse>(
      `/api/v1/workspaces/${workspaceId}/metrics`,
    ),
  getWorkspaceSettings: (workspaceId: string) =>
    request<{ settings: WorkspaceSettingsDTO }>(
      `/api/v1/workspaces/${workspaceId}/settings`,
    ),
  updateWorkspaceSettings: (
    workspaceId: string,
    patch: UpdateWorkspaceSettingsInput,
  ) =>
    request<{ settings: WorkspaceSettingsDTO }>(
      `/api/v1/workspaces/${workspaceId}/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),

  // Providers
  listProviders: () =>
    request<{
      providers: ProviderDTO[];
      recommendedModels: Record<string, string[]>;
    }>('/api/v1/providers'),
  createProvider: (input: CreateProviderInput) =>
    request<{ provider: ProviderDTO }>('/api/v1/providers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProvider: (id: string, input: Partial<CreateProviderInput>) =>
    request<{ provider: ProviderDTO }>(`/api/v1/providers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  testProvider: (id: string) =>
    request<{
      result: {
        ok: boolean;
        latencyMs: number;
        message: string;
        availableModels?: string[];
      };
    }>(`/api/v1/providers/${id}/test`, { method: 'POST' }),
  deleteProvider: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/providers/${id}`, {
      method: 'DELETE',
    }),

  // Cognitive Engine
  listCognitiveSessions: (workspaceId: string) =>
    request<{ sessions: CognitiveSessionDTO[]; persistence?: { note: string } }>(
      `/api/v1/cognitive/sessions?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  getCognitiveSession: (sessionId: string) =>
    request<{ session: CognitiveSessionDTO; steps: CognitiveStepDTO[] }>(
      `/api/v1/cognitive/sessions/${sessionId}`,
    ),
  deleteCognitiveSession: (sessionId: string) =>
    request<{ deleted: boolean }>(`/api/v1/cognitive/sessions/${sessionId}`, {
      method: 'DELETE',
    }),

  async streamCognitiveRun(
    payload: {
      workspaceId: string;
      sessionId?: string;
      prompt: string;
      providerId?: string;
      model?: string;
      depth: CognitiveDepth;
      mode?: CognitiveMode;
      enableTools: boolean;
      enableMemoryRecall: boolean;
      autoConsolidateMemory: boolean;
      thinkspaceId?: string;
    },
    onEvent: (eventType: string, data: Record<string, unknown>) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const res = await fetch('/api/v1/cognitive/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok || !res.body) {
      throw new ApiError(
        `Stream connection failed (${res.status})`,
        res.status,
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (!block.trim() || block.startsWith(':')) continue;
        let eventName = 'message';
        let dataStr = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataStr += line.slice(5).trim();
          }
        }
        if (dataStr) {
          try {
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;
            onEvent(eventName, parsed);
          } catch {
            // ignore
          }
        }
      }
    }
  },

  // Memory
  listMemory: (workspaceId: string, q?: string) =>
    request<{
      items: Array<MemoryNodeDTO & { persisted?: boolean }>;
      liveCount?: number;
      persistedCount?: number;
      note?: string;
    }>(
      `/api/v1/memory?workspaceId=${encodeURIComponent(workspaceId)}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
    ),
  createMemory: (input: CreateMemoryInput) =>
    request<{ item: MemoryNodeDTO }>('/api/v1/memory', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/memory/${id}`, {
      method: 'DELETE',
    }),

  // ThinkSpace & Innovation Lab
  listThinkSpaces: (workspaceId: string) =>
    request<{ thinkspaces: ThinkSpaceDTO[]; persistence?: { note: string } }>(
      `/api/v1/thinkspaces?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  createThinkSpace: (input: {
    workspaceId: string;
    title: string;
    description?: string;
  }) =>
    request<{ thinkspace: ThinkSpaceDTO }>('/api/v1/thinkspaces', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getThinkSpace: (id: string) =>
    request<{
      thinkspace: ThinkSpaceDTO;
      nodes: ThinkSpaceNodeDTO[];
      edges: ThinkSpaceEdgeDTO[];
    }>(`/api/v1/thinkspaces/${id}`),
  createThinkSpaceNode: (
    thinkspaceId: string,
    input: {
      type: ThinkSpaceNodeType;
      title: string;
      content?: string;
      x: number;
      y: number;
    },
  ) =>
    request<{ node: ThinkSpaceNodeDTO }>(
      `/api/v1/thinkspaces/${thinkspaceId}/nodes`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  updateThinkSpaceNode: (
    thinkspaceId: string,
    nodeId: string,
    patch: Partial<{
      type: ThinkSpaceNodeType;
      title: string;
      content: string;
      x: number;
      y: number;
    }>,
  ) =>
    request<{ node: ThinkSpaceNodeDTO }>(
      `/api/v1/thinkspaces/${thinkspaceId}/nodes/${nodeId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  deleteThinkSpaceNode: (thinkspaceId: string, nodeId: string) =>
    request<{ deleted: boolean }>(
      `/api/v1/thinkspaces/${thinkspaceId}/nodes/${nodeId}`,
      { method: 'DELETE' },
    ),
  createThinkSpaceEdge: (
    thinkspaceId: string,
    input: {
      sourceNodeId: string;
      targetNodeId: string;
      relation: ThinkSpaceEdgeType;
      label?: string;
    },
  ) =>
    request<{ edge: ThinkSpaceEdgeDTO }>(
      `/api/v1/thinkspaces/${thinkspaceId}/edges`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  runThinkSpaceAi: (
    thinkspaceId: string,
    input: {
      action: 'expand' | 'synthesize' | 'critique' | 'alternatives';
      nodeIds: string[];
      instruction?: string;
      providerId?: string;
      model?: string;
    },
  ) =>
    request<{
      createdNodes: ThinkSpaceNodeDTO[];
      createdEdges: ThinkSpaceEdgeDTO[];
      rationale: string;
    }>(`/api/v1/thinkspaces/${thinkspaceId}/ai`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  listThinkSpaceLabs: (thinkspaceId: string) =>
    request<{ sessions: ThinkSpaceLabSessionDTO[] }>(
      `/api/v1/thinkspaces/${thinkspaceId}/lab`,
    ),
  runThinkSpaceLab: (
    thinkspaceId: string,
    input: { idea: string; constraints?: string; providerId?: string; model?: string },
  ) =>
    request<{ lab: ThinkSpaceLabSessionDTO }>(
      `/api/v1/thinkspaces/${thinkspaceId}/lab`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  // Agents & Orchestration
  listAgents: (workspaceId: string) =>
    request<{
      agents: AgentDefinitionDTO[];
      agentSweep?: PersistedAgentSweep[];
      sweepRuns?: number;
      sweepSource?: string;
    }>(`/api/v1/agents?workspaceId=${encodeURIComponent(workspaceId)}`),
  createAgent: (input: CreateAgentInput) =>
    request<{ agent: AgentDefinitionDTO }>('/api/v1/agents', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteAgent: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/agents/${id}`, {
      method: 'DELETE',
    }),
  listOrchestrations: (workspaceId: string) =>
    request<{ runs: OrchestrationRunDTO[] }>(
      `/api/v1/orchestrations?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  getOrchestration: (id: string) =>
    request<{ run: OrchestrationRunDTO }>(`/api/v1/orchestrations/${id}`),
  startOrchestration: (input: CreateOrchestrationInput) =>
    request<{ run: OrchestrationRunDTO }>('/api/v1/orchestrations', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  cancelOrchestration: (id: string) =>
    request<{ cancelled: boolean; run: OrchestrationRunDTO }>(
      `/api/v1/orchestrations/${id}/cancel`,
      { method: 'POST' },
    ),

  // Autonomous Application Factory & Library
  listApplications: (workspaceId: string) =>
    request<{ applications: GeneratedApplicationDTO[] }>(
      `/api/v1/applications?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  createApplication: (input: CreateApplicationInput) =>
    request<{ application: GeneratedApplicationDTO }>('/api/v1/applications', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getApplication: (id: string) =>
    request<{
      application: GeneratedApplicationDTO;
      files: Array<{ path: string; size: number }>;
      logs: string[];
    }>(`/api/v1/applications/${id}`),
  readApplicationFile: (id: string, filePath: string) =>
    request<{ path: string; content: string }>(
      `/api/v1/applications/${id}/file?path=${encodeURIComponent(filePath)}`,
    ),
  startApplication: (id: string) =>
    request<{ application: GeneratedApplicationDTO; logs: string[] }>(
      `/api/v1/applications/${id}/start`,
      { method: 'POST' },
    ),
  stopApplication: (id: string) =>
    request<{ application: GeneratedApplicationDTO }>(
      `/api/v1/applications/${id}/stop`,
      { method: 'POST' },
    ),
  deployApplication: (id: string) =>
    request<{
      result: { ok: boolean; message: string };
      application: GeneratedApplicationDTO;
    }>(`/api/v1/applications/${id}/deploy`, { method: 'POST' }),
  scanApplication: (id: string) =>
    request<{
      scan: { buildOk: boolean; testOk: boolean; bugsDetected: BugReportDTO[] };
      application: GeneratedApplicationDTO;
    }>(`/api/v1/applications/${id}/scan`, { method: 'POST' }),
  deleteApplication: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/applications/${id}`, {
      method: 'DELETE',
    }),

  // Bug Intelligence
  listBugs: (workspaceId: string, applicationId?: string) =>
    request<{ bugs: BugReportDTO[] }>(
      `/api/v1/bugs?workspaceId=${encodeURIComponent(workspaceId)}${applicationId ? `&applicationId=${encodeURIComponent(applicationId)}` : ''}`,
    ),
  getBugSummary: (workspaceId: string) =>
    request<{
      summary: {
        total: number;
        open: number;
        resolved: number;
        byStatus: Record<string, number>;
        bySeverity: Record<string, number>;
        persistedFailureLessons: number;
        note: string;
      };
    }>(`/api/v1/bugs/summary?workspaceId=${encodeURIComponent(workspaceId)}`),
  repairBug: (id: string) =>
    request<{ bug: BugReportDTO }>(`/api/v1/bugs/${id}/repair`, {
      method: 'POST',
    }),

  // GitHub Control
  getGithubStatus: (workspaceId: string) =>
    request<{ status: GithubStatusResponse }>(
      `/api/v1/github/status?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  initGithubLocal: () =>
    request<{ initialized: boolean; branch: string }>('/api/v1/github/init', {
      method: 'POST',
    }),
  commitApplicationToGithub: (
    appId: string,
    workspaceId: string,
    pushRemote = false,
  ) =>
    request<{
      result: {
        committed: boolean;
        pushed: boolean;
        commitSha: string | null;
        message: string;
      };
    }>(`/api/v1/github/applications/${appId}/commit`, {
      method: 'POST',
      body: JSON.stringify({ workspaceId, pushRemote }),
    }),

  // Scheduler & Reports
  getSchedulerOverview: (workspaceId: string) =>
    request<{
      overview: WorkspaceMetricsResponse['schedule'];
      reports: EngineeringReportDTO[];
      history?: {
        liveReports: number;
        persistedReports: number;
        repo?: {
          persistedReportDays: number;
          latestReportDate: string | null;
          duplicateCrons: Array<{ cron: string; workflows: number }>;
          workflows: Array<{ file: string; name: string; crons: string[] }>;
          note: string;
        };
        note: string;
      };
    }>(`/api/v1/scheduler/overview?workspaceId=${encodeURIComponent(workspaceId)}`),
  triggerSchedulerNow: (workspaceId: string) =>
    request<{ run: SchedulerRunDTO }>('/api/v1/scheduler/trigger', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),

  // GitHub Ecosystem, Bot Repos, Issues & Daily Engineering Reports
  getEcosystemOverview: (workspaceId: string) =>
    request<{
      overview: {
        connected: boolean;
        message: string;
        mainRepo: {
          fullName: string;
          htmlUrl: string;
          defaultBranch: string;
          latestCommitSha: string | null;
          latestCommitMessage: string | null;
          latestCommitUrl: string | null;
          openIssues: number;
          closedIssues: number;
          openPullRequests: number;
          stars?: number;
          forks?: number;
          watchers?: number;
          views14d?: number | null;
          clones14d?: number | null;
          topics?: string[];
          latestWorkflow: {
            name: string;
            status: string;
            conclusion: string | null;
            htmlUrl: string;
            createdAt: string;
          } | null;
        };
        botRepositories: BotRepositoryDTO[];
        issues: GithubIssueRecordDTO[];
        pullRequests?: PullRequestRecordDTO[];
        recentCommits: Array<{
          repo: string;
          sha: string;
          message: string;
          author: string;
          date: string;
          url: string;
        }>;
        recentPullRequests: Array<{
          repo: string;
          number: number;
          title: string;
          state: string;
          url: string;
        }>;
      };
      reports: DailyEngineeringReportDTO[];
      schedule: WorkspaceMetricsResponse['schedule'];
      hasAiProvider: boolean;
      persisted?: PersistedStats;
      persistedReports?: PersistedDailyReport[];
      persistedReportsNote?: string | null;
    }>(`/api/v1/ecosystem/overview?workspaceId=${encodeURIComponent(workspaceId)}`),
  syncEcosystem: (workspaceId: string) =>
    request<{ overview: unknown }>('/api/v1/ecosystem/sync', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),
  createGithubIssue: (input: CreateGithubIssueInput) =>
    request<{ issue: GithubIssueRecordDTO; created: boolean }>(
      '/api/v1/ecosystem/issues',
      { method: 'POST', body: JSON.stringify(input) },
    ),
  publishAllBots: (workspaceId: string) =>
    request<{
      published: BotRepositoryDTO[];
      errors: Array<{ repoName: string; error: string }>;
    }>('/api/v1/ecosystem/bots/publish', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),
  runDailyEngineeringNow: (workspaceId: string, maxCommits = 10) =>
    request<{ report: DailyEngineeringReportDTO }>(
      '/api/v1/ecosystem/daily/run',
      {
        method: 'POST',
        body: JSON.stringify({ workspaceId, maxCommits }),
      },
    ),

  // Growth & Publicity Engine
  getGrowthOverview: (workspaceId: string, applicationId?: string) =>
    request<{
      profiles: GrowthProfileDTO[];
      campaigns: GrowthCampaignItemDTO[];
      assets: GrowthAssetDTO[];
      analytics: GrowthAnalyticsSnapshotDTO[];
      recommendations: string[];
      persistence?: { liveProfiles: number; repoProfiles: number; applications: number; source: string };
    }>(
      `/api/v1/growth/overview?workspaceId=${encodeURIComponent(workspaceId)}${applicationId ? `&applicationId=${encodeURIComponent(applicationId)}` : ''}`,
    ),
  optimizeAppVisibility: (appId: string) =>
    request<{ profile: GrowthProfileDTO }>(
      `/api/v1/growth/applications/${appId}/optimize`,
      { method: 'POST' },
    ),
  generateAppCampaign: (appId: string) =>
    request<{ items: GrowthCampaignItemDTO[] }>(
      `/api/v1/growth/applications/${appId}/campaign`,
      { method: 'POST' },
    ),
  generateAppStudioAssets: (appId: string) =>
    request<{ assets: GrowthAssetDTO[] }>(
      `/api/v1/growth/applications/${appId}/studio`,
      { method: 'POST' },
    ),
  captureAppAnalytics: (appId: string) =>
    request<{ snapshot: GrowthAnalyticsSnapshotDTO }>(
      `/api/v1/growth/applications/${appId}/analytics`,
      { method: 'POST' },
    ),
  updateGrowthCampaignStatus: (
    id: string,
    approvalStatus: GrowthCampaignItemDTO['approvalStatus'],
    scheduledFor?: string | null,
  ) =>
    request<{ item: GrowthCampaignItemDTO }>(`/api/v1/growth/campaigns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ approvalStatus, scheduledFor }),
    }),
  getOrgGrowth: (workspaceId: string) =>
    request<{
      summary: {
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
      } | null;
    }>(`/api/v1/growth/org?workspaceId=${encodeURIComponent(workspaceId)}`),

  // Global Autonomous Problem Discovery
  getGlobalOverview: (workspaceId: string) =>
    request<{
      sources: ResearchSourceDTO[];
      problems: DiscoveredProblemDTO[];
      stats: {
        sourcesMonitored: number;
        sourcesScannedOk: number;
        sourcesFailed: number;
        totalDiscovered: number;
        verifiedProblems: number;
        emergingOpportunities: number;
        duplicatesBlocked: number;
        rejectedOpportunities: number;
        solutionsBuilt: number;
      } | null;
      persistence?: {
        persistedReportDays: number;
        issuesDiscoveredInReports: number;
        issuesCreatedInReports: number;
        builtApplications: number;
        note: string;
      };
    }>(`/api/v1/global/overview?workspaceId=${encodeURIComponent(workspaceId)}`),
  runGlobalDiscovery: (workspaceId: string, forceScan = true, executeTop = false) =>
    request<{
      result: {
        sourcesScanned: number;
        sourcesFailed: number;
        discovered: DiscoveredProblemDTO[];
        executedAppId: string | null;
      };
    }>('/api/v1/global/discover', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, forceScan, executeTop }),
    }),
  executeTopOpportunity: (workspaceId: string) =>
    request<{
      outcome: {
        problem: DiscoveredProblemDTO;
        application: GeneratedApplicationDTO;
      } | null;
    }>('/api/v1/global/execute-top', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),

  // Modular Agent Registry & Ecosystem Consolidation
  getModularAgentsRegistry: () =>
    request<{ agents: ModularAgentManifestDTO[] }>('/api/v1/agents/registry'),
  verifyModularAgentsRegistry: () =>
    request<{
      verification: {
        total: number;
        passed: number;
        failed: number;
        results: Array<{ slug: string; name: string; ok: boolean; output: string }>;
      };
    }>('/api/v1/agents/registry/verify', {
      method: 'POST',
      // Verifying 25 agents spawns a test process per agent on the server;
      // on free hosting that legitimately takes over the 30s default.
      timeoutMs: 180_000,
    }),
  updateEcosystemTopics: (workspaceId: string) =>
    request<{ result: { ok: boolean; topics: string[] } }>('/api/v1/ecosystem/topics', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),
  consolidateLegacyBots: (workspaceId: string) =>
    request<{
      result: {
        archived: Array<{ repoName: string; agentSlug: string; url: string }>;
        skipped: Array<{ repoName: string; reason: string }>;
      };
    }>('/api/v1/ecosystem/consolidate', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),

  // Deployment Adapters, Provider Usage & Job Retry
  getDeploymentOverview: (workspaceId: string) =>
    request<{
      providers: Array<{
        provider: DeploymentTargetDTO['provider'];
        configured: boolean;
        requiredConfig: string;
        note: string;
      }>;
      targets: DeploymentTargetDTO[];
      applications: Array<{
        id: string;
        name: string;
        slug: string;
        language: string;
        buildStatus: string;
        testStatus: string;
        deploymentStatus: string;
        deployable: boolean;
        reason: string;
      }>;
      usage: {
        requests: number;
        failures: number;
        rateLimits: number;
        tokensIn: number;
        tokensOut: number;
        estimatedCostUsd: number;
        avgLatencyMs: number;
        byProvider: Record<string, unknown>;
      };
    }>(`/api/v1/deployment/overview?workspaceId=${encodeURIComponent(workspaceId)}`),
  deployToTarget: (
    workspaceId: string,
    applicationId: string,
    provider: DeploymentTargetDTO['provider'],
  ) =>
    request<{ target: DeploymentTargetDTO }>('/api/v1/deployment/deploy', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, applicationId, provider }),
    }),
  getProviderUsage: () =>
    request<{
      usage: {
        requests: number;
        failures: number;
        rateLimits: number;
        tokensIn: number;
        tokensOut: number;
        estimatedCostUsd: number;
        avgLatencyMs: number;
      };
    }>('/api/v1/providers/usage'),
  retryQueueJob: (jobId: string) =>
    request<{ job: unknown }>(`/api/v1/scheduler/jobs/${jobId}/retry`, {
      method: 'POST',
    }),

  // Advanced feature pack (status is public; controls are operator-only)
  advancedStatus: () =>
    request<{
      features: Array<{
        id: string;
        name: string;
        enabled: boolean;
        optOutEnv: string;
      }>;
      note: string;
    }>('/api/v1/advanced/status'),
  observability: () =>
    request<{ report: any; persisted: any; liveNote: string }>(
      '/api/v1/advanced/observability',
    ),
  issueScout: () => request<{ scout: any }>('/api/v1/advanced/scout'),
  runIssueScout: () =>
    request<{ scout: any; solveRun: any; alreadyRunning?: boolean }>(
      '/api/v1/advanced/scout/run',
      { method: 'POST', timeoutMs: 120_000 },
    ),
  // Async: server accepts (202) and solves in the background; the
  // page polls issueScout() for live stages. Long timeout only covers
  // a waking free host, not the multi-minute solve itself.
  proposeSolution: (url: string) =>
    request<{ accepted: boolean; scout: any; solveRun: any; alreadyRunning?: boolean }>(
      '/api/v1/advanced/scout/propose',
      { method: 'POST', body: JSON.stringify({ url }), timeoutMs: 120_000 },
    ),
  approveScoutComment: (url: string) =>
    request<{ proposal: any; scout: any }>('/api/v1/advanced/scout/approve-comment', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  postScoutCorrection: (url: string, text?: string) =>
    request<{ proposal: any; scout: any }>('/api/v1/advanced/scout/correction', {
      method: 'POST',
      body: JSON.stringify({ url, text }),
    }),
  rejectScoutProposal: (url: string) =>
    request<{ proposal: any; scout: any }>('/api/v1/advanced/scout/reject', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  missionPlan: (goal: string) =>
    request<{
      mission: any;
      plan: {
        goal: string;
        summary: string;
        tasks: Array<{
          title: string;
          agent: string;
          category: string;
          priority: string;
          acceptanceCriteria: string[];
          dependsOn: number[];
        }>;
        risks: string[];
      };
    }>('/api/v1/advanced/mission/plan', {
      method: 'POST',
      body: JSON.stringify({ goal }),
    }),
  missions: () =>
    request<{ missions: any[]; counts: Record<string, number>; persistence: string }>(
      '/api/v1/advanced/missions',
    ),
  missionApprove: (id: string) =>
    request<{ mission: any }>(`/api/v1/advanced/missions/${id}/approve`, {
      method: 'POST',
    }),
  missionAction: (id: string, action: 'reject' | 'cancel' | 'retry') =>
    request<{ mission: any }>(`/api/v1/advanced/missions/${id}/${action}`, {
      method: 'POST',
    }),
  ciDiagnose: (log: string) =>
    request<{ diagnosis: Record<string, unknown> }>('/api/v1/advanced/ci/diagnose', {
      method: 'POST',
      body: JSON.stringify({ log }),
    }),
  releaseDraft: (currentVersion: string, commits: string[]) =>
    request<{ release: Record<string, unknown> }>('/api/v1/advanced/release/draft', {
      method: 'POST',
      body: JSON.stringify({ currentVersion, commits }),
    }),
};
