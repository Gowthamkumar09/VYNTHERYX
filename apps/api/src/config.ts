import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(rootDir, '.env') });

// Rename migration (2026-12-24): VYNTRIX -> VYNTHERYX. Legacy VYNTRIX_*
// environment variables (existing Render/GitHub secrets) keep working as
// fallbacks until they are renamed to VYNTHERYX_*.
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith('VYNTRIX_')) {
    const renamed = `VYNTHERYX_${key.slice('VYNTRIX_'.length)}`;
    if (process.env[renamed] === undefined) process.env[renamed] = value;
  }
}


export interface SchedulerConfig {
  /**
   * Opt-in in-process 24/7 scheduler. Default OFF so tests, local dev and
   * GitHub-Actions-driven deployments never double-run jobs or burn the
   * Groq free-tier budget. Enable on a long-lived host with
   * VYNTHERYX_SCHEDULER=1.
   */
  enabled: boolean;
  /** How often the scheduler checks whether a job is due. */
  tickMs: number;
  /** Global discovery interval (default 6h, matching the Actions cron). */
  discoveryIntervalMs: number;
  /** Daily mission time in Asia/Kolkata (env wins over workspace UI). */
  dailyHourIst: number;
  dailyMinuteIst: number;
  /**
   * Minimum quiet gap between two queued jobs. Jobs run strictly one at a
   * time; the gap keeps a burst of queued work inside Groq free-tier
   * tokens-per-minute limits.
   */
  jobGapMs: number;
}

export interface AppRepoConfig {
  /**
   * Opt-in (VYNTHERYX_CREATE_APP_REPOS=1): publish each verified generated
   * app as its own public repo owner/<slug>. Default OFF.
   */
  enabled: boolean;
  /**
   * VYNTHERYX_GITHUB_PAT. Required when enabled: the Actions GITHUB_TOKEN
   * cannot create user repositories. Never log this value.
   */
  pat: string;
  /** VYNTHERYX_GITHUB_OWNER; empty = derive from the main repo full name. */
  owner: string;
  /**
   * Publish only slugs explicitly approved via
   * VYNTHERYX_PUBLISH_APPROVED_SLUGS (comma-separated). Default ON:
   * only VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=0 restores autonomous
   * publishing after quality gates.
   */
  requireApproval?: boolean;
  approvedSlugs?: string[];
}

export type OperatorRole = 'viewer' | 'operator' | 'admin';
export interface OperatorAccount { name: string; role: OperatorRole; token: string }

/** Parse VYNTHERYX_OPERATOR_ACCOUNTS; malformed entries are dropped, never guessed. */
export function parseOperatorAccounts(raw: string | undefined): OperatorAccount[] {
  const out: OperatorAccount[] = [];
  for (const entry of (raw || '').split(';')) {
    const parts = entry.split('|');
    if (parts.length !== 3) continue;
    const [name, role, token] = parts.map((x) => x.trim());
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) continue;
    if (role !== 'viewer' && role !== 'operator' && role !== 'admin') continue;
    if (token.length < 12) continue; // scoped tokens must not be guessable-short
    if (out.some((a) => a.name === name)) continue;
    out.push({ name, role, token });
  }
  return out;
}

/**
 * Fail-fast config validation (#64): every malformed value is listed at
 * once instead of booting into a half-broken state. Only malformed
 * values fail; optional-but-absent secrets stay a health/auth concern
 * (production already fails closed without an operator token).
 */
export function validateConfig(config: AppConfig): string[] {
  const issues: string[] = [];
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) issues.push(`port out of range: ${config.port}`);
  for (const origin of config.corsOrigins) {
    try { const u = new URL(origin); if (!['http:', 'https:'].includes(u.protocol)) issues.push(`cors origin not http(s): ${origin}`); }
    catch { issues.push(`cors origin is not a URL: ${origin}`); }
  }
  const urls: Array<[string, string]> = [
    ['groqBaseUrl', config.envProviders.groqBaseUrl], ['openaiBaseUrl', config.envProviders.openaiBaseUrl],
    ['ollamaBaseUrl', config.envProviders.ollamaBaseUrl], ['alertWebhookUrl', config.alertWebhookUrl],
    ['otlpEndpoint', config.otlpEndpoint],
  ];
  for (const [name, value] of urls) {
    if (!value) continue;
    try { const u = new URL(value); if (!['http:', 'https:'].includes(u.protocol)) issues.push(`${name} not http(s)`); }
    catch { issues.push(`${name} is not a valid URL`); }
  }
  if (config.scheduler.dailyHourIst < 0 || config.scheduler.dailyHourIst > 23) issues.push('scheduler.dailyHourIst out of range');
  if (config.scheduler.dailyMinuteIst < 0 || config.scheduler.dailyMinuteIst > 59) issues.push('scheduler.dailyMinuteIst out of range');
  const names = new Set<string>();
  for (const a of config.operatorAccounts) { if (names.has(a.name)) issues.push(`duplicate operator account: ${a.name}`); names.add(a.name); }
  return issues;
}

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  /** Only enable behind a trusted reverse proxy (Render/Oracle + nginx). */
  trustProxy: boolean;
  dbPath: string;
  keyPath: string;
  rootDir: string;
  applicationsDir: string;
  reportsDir: string;
  documentationDir: string;
  bugReportsDir: string;
  webDistDir: string;
  githubToken: string;
  /**
   * Bearer token required for /api/v1/* (except health). The user invents
   * this value. Empty = loopback-only locally; in production the API fails
   * closed for everyone until it is set.
   */
  apiToken: string;
  /**
   * Extra named operator accounts (#135/#136 RBAC), from
   * VYNTHERYX_OPERATOR_ACCOUNTS="name|role|token;name2|viewer|token2".
   * Roles: viewer (read-only), operator (writes), admin (all).
   * The primary apiToken is always account "operator" with admin.
   * Tokens are never logged or returned by any route.
   */
  operatorAccounts: OperatorAccount[];
  /** Opt-in OTLP/HTTP traces endpoint (#82); empty = no export. */
  otlpEndpoint: string;
  /** Allowed CORS origins. Defaults to local dev origins. */
  corsOrigins: string[];
  scheduler: SchedulerConfig;
  appRepos: AppRepoConfig;
  /** Encrypted GitHub-issue operator-state vault; opt out with VYNTHERYX_STATE_VAULT=0. */
  stateVaultEnabled: boolean;
  /** Opt-in failure alert webhook (VYNTHERYX_ALERT_WEBHOOK_URL); empty = disabled. Never log it. */
  alertWebhookUrl: string;
  /**
   * Hard token-budget ceiling for this process (VYNTHERYX_TOKEN_BUDGET_LIMIT).
   * 0 = use the workspace tokenBudgetLimit setting instead.
   */
  tokenBudgetLimit: number;
  envProviders: {
    /** Groq (OpenAI-compatible) — preferred free provider when set. */
    groqApiKey: string;
    groqBaseUrl: string;
    groqModel: string;
    geminiApiKey: string;
    geminiModel?: string;
    openaiApiKey: string;
    openaiBaseUrl: string;
    openaiModel?: string;
    cerebrasApiKey?: string;
    cerebrasBaseUrl?: string;
    cerebrasModel?: string;
    mistralApiKey?: string;
    mistralBaseUrl?: string;
    mistralModel?: string;
    openrouterApiKey?: string;
    openrouterBaseUrl?: string;
    openrouterModel?: string;
    togetherApiKey?: string;
    togetherBaseUrl?: string;
    togetherModel?: string;
    sambanovaApiKey?: string;
    sambanovaBaseUrl?: string;
    sambanovaModel?: string;
    huggingfaceApiKey?: string;
    huggingfaceBaseUrl?: string;
    huggingfaceModel?: string;
    metaApiKey?: string;
    metaBaseUrl?: string;
    metaModel?: string;
    anthropicApiKey: string;
    ollamaBaseUrl: string;
  };
}

export function parseBooleanEnv(value: string | undefined): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value || '').trim().toLowerCase());
}

/** Default-on boolean: only an explicit 0/false/no/off disables it. */
export function parseBooleanEnvDefaultOn(value: string | undefined): boolean {
  return !['0', 'false', 'no', 'off'].includes((value || '').trim().toLowerCase());
}

/** Parse an integer env var, falling back and clamping to [min, max]. */
export function parseIntEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || value === undefined || value.trim() === '') {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const isProduction = nodeEnv === 'production';
  const port = parseIntEnv(process.env.PORT, 4310, 1, 65535);
  // Production hosts (Render, Docker, Oracle VM) must bind all interfaces;
  // local dev stays loopback-only unless HOST is set explicitly.
  const host = process.env.HOST || (isProduction ? '0.0.0.0' : '127.0.0.1');
  const dbPath = path.resolve(
    rootDir,
    process.env.VYNTHERYX_DB_PATH || './data/vyntheryx.db',
  );
  const keyPath = path.resolve(
    rootDir,
    process.env.VYNTHERYX_KEY_PATH || './data/.vyntheryx.key',
  );

  const corsOrigins = (process.env.VYNTHERYX_CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const scheduler: SchedulerConfig = {
    enabled: parseBooleanEnv(process.env.VYNTHERYX_SCHEDULER),
    tickMs:
      parseIntEnv(process.env.VYNTHERYX_SCHEDULER_TICK_SECONDS, 30, 5, 3600) *
      1000,
    discoveryIntervalMs:
      parseIntEnv(process.env.VYNTHERYX_DISCOVERY_INTERVAL_HOURS, 6, 1, 168) *
      60 *
      60 *
      1000,
    dailyHourIst: parseIntEnv(process.env.VYNTHERYX_DAILY_HOUR_IST, 6, 0, 23),
    dailyMinuteIst: parseIntEnv(process.env.VYNTHERYX_DAILY_MINUTE_IST, 0, 0, 59),
    jobGapMs:
      parseIntEnv(process.env.VYNTHERYX_JOB_GAP_SECONDS, 60, 0, 3600) * 1000,
  };

  const config: AppConfig = {
    nodeEnv,
    isProduction,
    port,
    host,
    trustProxy: parseBooleanEnv(process.env.VYNTHERYX_TRUST_PROXY),
    dbPath,
    keyPath,
    rootDir,
    applicationsDir: path.join(rootDir, 'applications'),
    reportsDir: process.env.VYNTHERYX_REPORTS_DIR
      ? path.resolve(rootDir, process.env.VYNTHERYX_REPORTS_DIR)
      : process.env.NODE_TEST_CONTEXT
        ? path.join(os.tmpdir(), 'vyntheryx-test-reports')
        : path.join(rootDir, 'reports'),
    documentationDir: path.join(rootDir, 'documentation'),
    bugReportsDir: path.join(rootDir, 'bug-reports'),
    webDistDir: process.env.VYNTHERYX_WEB_DIST
      ? path.resolve(rootDir, process.env.VYNTHERYX_WEB_DIST)
      : path.join(rootDir, 'apps', 'web', 'dist'),
    // Mission Control bridge + GitHub ops: GITHUB_TOKEN wins, the
    // app-repo PAT name is an accepted alias (legacy VYNTRIX_GITHUB_PAT
    // is renamed by the shim above). Never log this value.
    githubToken:
      (process.env.GITHUB_TOKEN || '').trim() ||
      (process.env.VYNTHERYX_GITHUB_PAT || '').trim() ||
      '',
    apiToken: process.env.VYNTHERYX_API_TOKEN || '',
    operatorAccounts: parseOperatorAccounts(process.env.VYNTHERYX_OPERATOR_ACCOUNTS),
    otlpEndpoint: (process.env.VYNTHERYX_OTLP_ENDPOINT || '').trim(),
    corsOrigins: corsOrigins.length
      ? corsOrigins
      : [
          'http://127.0.0.1:4310',
          'http://localhost:4310',
          'http://127.0.0.1:5173',
          'http://localhost:5173',
        ],
    scheduler,
    stateVaultEnabled: !['0', 'false', 'no', 'off'].includes((process.env.VYNTHERYX_STATE_VAULT || '').trim().toLowerCase()),
    alertWebhookUrl: (process.env.VYNTHERYX_ALERT_WEBHOOK_URL || '').trim(),
    tokenBudgetLimit: parseIntEnv(process.env.VYNTHERYX_TOKEN_BUDGET_LIMIT, 0, 0, 1_000_000_000),
    appRepos: {
      enabled: parseBooleanEnv(process.env.VYNTHERYX_CREATE_APP_REPOS),
      pat: (process.env.VYNTHERYX_GITHUB_PAT || '').trim(),
      owner: (process.env.VYNTHERYX_GITHUB_OWNER || '').trim(),
      requireApproval: parseBooleanEnvDefaultOn(process.env.VYNTHERYX_PUBLISH_REQUIRE_APPROVAL),
      approvedSlugs: (process.env.VYNTHERYX_PUBLISH_APPROVED_SLUGS || '')
        .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    },
    envProviders: {
      groqApiKey: (process.env.GROQ_API_KEY || '').trim() || '',
      groqBaseUrl:
        process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
      groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      geminiApiKey:
        (process.env.GEMINI_API_KEY || '').trim() || (process.env.GOOGLE_API_KEY || '').trim() || '',
      openaiApiKey: (process.env.OPENAI_API_KEY || '').trim() || '',
      openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      geminiModel: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
      openaiModel: process.env.OPENAI_MODEL || 'gpt-4o',
      cerebrasApiKey: (process.env.CEREBRAS_API_KEY || '').trim() || '',
      cerebrasBaseUrl:
        process.env.CEREBRAS_BASE_URL || 'https://api.cerebras.ai/v1',
      cerebrasModel: process.env.CEREBRAS_MODEL || 'llama-3.3-70b',
      mistralApiKey: (process.env.MISTRAL_API_KEY || '').trim() || '',
      mistralBaseUrl:
        process.env.MISTRAL_BASE_URL || 'https://api.mistral.ai/v1',
      mistralModel: process.env.MISTRAL_MODEL || 'mistral-small-latest',
      openrouterApiKey: (process.env.OPENROUTER_API_KEY || '').trim() || '',
      openrouterBaseUrl:
        process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
      openrouterModel:
        process.env.OPENROUTER_MODEL || 'openrouter/free',
      togetherApiKey: (process.env.TOGETHER_API_KEY || '').trim() || '',
      togetherBaseUrl:
        process.env.TOGETHER_BASE_URL || 'https://api.together.xyz/v1',
      togetherModel:
        process.env.TOGETHER_MODEL ||
        'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      sambanovaApiKey: (process.env.SAMBANOVA_API_KEY || '').trim() || '',
      sambanovaBaseUrl:
        process.env.SAMBANOVA_BASE_URL || 'https://api.sambanova.ai/v1',
      sambanovaModel:
        process.env.SAMBANOVA_MODEL || 'Meta-Llama-3.3-70B-Instruct',
      huggingfaceApiKey:
        (process.env.HUGGINGFACE_API_KEY || '').trim() || (process.env.HF_TOKEN || '').trim() || '',
      huggingfaceBaseUrl:
        process.env.HUGGINGFACE_BASE_URL || 'https://router.huggingface.co/v1',
      huggingfaceModel:
        process.env.HUGGINGFACE_MODEL || 'meta-llama/Llama-3.3-70B-Instruct',
      // Meta Model API (OpenAI-compatible). META_API_KEY is the name used
      // in Render/GitHub here; MODEL_API_KEY is Meta's documented alias.
      // Default model is Standard mode (not used to train Meta models);
      // *-contributor models are cheaper but grant training rights, so
      // they are only used when META_MODEL explicitly selects one.
      metaApiKey:
        (process.env.META_API_KEY || '').trim() || (process.env.MODEL_API_KEY || '').trim() || '',
      metaBaseUrl: process.env.META_BASE_URL || 'https://api.meta.ai/v1',
      metaModel: process.env.META_MODEL || 'muse-spark-1.3',
      anthropicApiKey: (process.env.ANTHROPIC_API_KEY || '').trim() || '',
      ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    },
    ...overrides,
  };
  const issues = validateConfig(config);
  if (issues.length) throw new Error(`Invalid configuration:\n- ${issues.join('\n- ')}`);
  return config;
}
