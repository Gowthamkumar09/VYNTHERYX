import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(rootDir, '.env') });

export interface AppConfig {
  port: number;
  host: string;
  dbPath: string;
  keyPath: string;
  rootDir: string;
  applicationsDir: string;
  reportsDir: string;
  documentationDir: string;
  bugReportsDir: string;
  webDistDir: string;
  githubToken: string;
  /** Bearer token required for /api/v1/* (except health). Empty = loopback-only. */
  apiToken: string;
  /** Allowed CORS origins. Defaults to local dev origins. */
  corsOrigins: string[];
  envProviders: {
    /** Groq (OpenAI-compatible) — preferred free provider when set. */
    groqApiKey: string;
    groqBaseUrl: string;
    groqModel: string;
    geminiApiKey: string;
    openaiApiKey: string;
    openaiBaseUrl: string;
    anthropicApiKey: string;
    ollamaBaseUrl: string;
  };
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const port = Number(process.env.PORT || 4310);
  const host = process.env.HOST || '127.0.0.1';
  const dbPath = path.resolve(
    rootDir,
    process.env.VYNTRIX_DB_PATH || './data/vyntrix.db',
  );
  const keyPath = path.resolve(
    rootDir,
    process.env.VYNTRIX_KEY_PATH || './data/.vyntrix.key',
  );

  const corsOrigins = (process.env.VYNTRIX_CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    port,
    host,
    dbPath,
    keyPath,
    rootDir,
    applicationsDir: path.join(rootDir, 'applications'),
    reportsDir: path.join(rootDir, 'reports'),
    documentationDir: path.join(rootDir, 'documentation'),
    bugReportsDir: path.join(rootDir, 'bug-reports'),
    webDistDir: path.join(rootDir, 'apps', 'web', 'dist'),
    githubToken: process.env.GITHUB_TOKEN || '',
    apiToken: process.env.VYNTRIX_API_TOKEN || '',
    corsOrigins: corsOrigins.length
      ? corsOrigins
      : [
          'http://127.0.0.1:4310',
          'http://localhost:4310',
          'http://127.0.0.1:5173',
          'http://localhost:5173',
        ],
    envProviders: {
      groqApiKey: process.env.GROQ_API_KEY || '',
      groqBaseUrl:
        process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
      groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      geminiApiKey:
        process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
      ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    },
    ...overrides,
  };
}
