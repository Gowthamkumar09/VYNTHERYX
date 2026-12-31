/**
 * Application persistence across DB resets.
 *
 * The free host's SQLite disk is ephemeral: every restart/redeploy wipes
 * generated_applications, so Application Library / App Repo Control /
 * Factory Override / Deployment Center showed 0 applications while the
 * real generated apps sit committed under applications/<slug>/ in the
 * repo. The disk is the durable truth; the DB is a rebuildable index.
 *
 * rehydrateApplicationsFromDisk() scans applications/ (manifest
 * vyntheryx.meta.json / legacy vyntrix.meta.json + README) and inserts
 * a DB row for every on-disk app missing from the workspace. Existing
 * rows are never overwritten (their build/test/deploy status is live
 * state), and slugs the operator deleted stay deleted via tombstones.
 * Rehydrated rows are honest: build/test status stays 'pending' with a
 * log note, because nothing was re-verified in this database.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DeploymentTargetDTO } from '@vyntheryx/shared';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';

export interface DiskApplication {
  slug: string;
  name: string;
  description: string;
  category: string;
  language: string;
  techStack: string[];
  rootPath: string;
  readmeMarkdown: string;
  hasServerEntrypoint: boolean;
  hasTests: boolean;
  createdAt: string | null;
}

interface AppManifest {
  name?: string;
  slug?: string;
  description?: string;
  category?: string;
  language?: string;
  techStack?: string[];
  createdAt?: string;
}

/** Some committed manifests are escaped JSON ({\"name\":...}); tolerate both. */
export function parseAppManifest(raw: string): AppManifest {
  for (const candidate of [raw, raw.replace(/\\"/g, '"')]) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as AppManifest;
      }
    } catch {
      // try next candidate
    }
  }
  return {};
}

function readText(file: string, cap = 20000): string {
  try {
    return fs.readFileSync(file, 'utf8').slice(0, cap);
  } catch {
    return '';
  }
}

function readmeTitle(readme: string): string {
  const match = readme.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : '';
}

function readmeDescription(readme: string): string {
  const lines = readme.split('\n');
  let inDescription = false;
  const paragraphs: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) paragraphs.push(current.join(' ').trim());
    current = [];
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,3}\s/.test(trimmed)) {
      flush();
      inDescription = /description|overview|about/i.test(trimmed);
      continue;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    if (trimmed.startsWith('>') || trimmed.startsWith('![') || trimmed.startsWith('|')) {
      continue;
    }
    if (inDescription || paragraphs.length === 0) current.push(trimmed);
  }
  flush();
  const text = (paragraphs.find((p) => p.length >= 20) ?? paragraphs[0] ?? '')
    .replace(/\*\*/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
  return text.slice(0, 400);
}

/** Corrupted manifests may carry non-string fields; never trust types. */
function manifestText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function detectLanguage(dir: string, manifestLanguage?: unknown): string {
  const declared = manifestText(manifestLanguage);
  if (declared) return declared.toLowerCase();
  const has = (name: string) => fs.existsSync(path.join(dir, name));
  if (has('requirements.txt') || has('pyproject.toml')) return 'python';
  if (has('package.json') || has('server.mjs')) return 'nodejs';
  if (has('pom.xml') || has('build.gradle')) return 'java';
  if (has('CMakeLists.txt')) return 'cpp';
  if (has('Makefile')) return 'c';
  return 'unknown';
}

function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function scanDiskApplications(applicationsDir: string): DiskApplication[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(applicationsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const apps: DiskApplication[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const slug = entry.name;
    const rootPath = path.join(applicationsDir, slug);
    const manifestRaw =
      readText(path.join(rootPath, 'vyntheryx.meta.json'), 8192) ||
      readText(path.join(rootPath, 'vyntrix.meta.json'), 8192);
    const manifest = manifestRaw ? parseAppManifest(manifestRaw) : {};
    const readme = readText(path.join(rootPath, 'README.md'));
    // A folder with neither manifest nor README is not a generated app.
    if (!manifestRaw && !readme) continue;
    const language = detectLanguage(rootPath, manifest.language);
    const declaredCreatedAt = manifestText(manifest.createdAt);
    let createdAt: string | null =
      declaredCreatedAt && !Number.isNaN(Date.parse(declaredCreatedAt))
        ? new Date(declaredCreatedAt).toISOString()
        : null;
    if (!createdAt) {
      try {
        createdAt = fs.statSync(rootPath).mtime.toISOString();
      } catch {
        createdAt = null;
      }
    }
    apps.push({
      slug,
      name: manifestText(manifest.name) || readmeTitle(readme) || titleFromSlug(slug),
      description:
        manifestText(manifest.description) ||
        readmeDescription(readme) ||
        `Generated application committed at applications/${slug}.`,
      category: manifestText(manifest.category) || 'Uncategorized',
      language,
      techStack:
        Array.isArray(manifest.techStack) && manifest.techStack.length
          ? manifest.techStack.map(String)
          : [language],
      rootPath,
      readmeMarkdown: readme,
      hasServerEntrypoint: fs.existsSync(path.join(rootPath, 'server.mjs')),
      hasTests: fs.existsSync(path.join(rootPath, 'tests')),
      createdAt,
    });
  }
  return apps.sort((a, b) => a.slug.localeCompare(b.slug));
}

export interface RehydrateResult {
  workspaceId: string | null;
  scanned: number;
  created: number;
  existing: number;
  skippedDeleted: number;
  /** Apps whose insert failed; skipped, never blocking the rest. */
  failed: number;
}

/**
 * Insert DB rows for on-disk applications missing from the workspace.
 * Idempotent and safe to call on startup and on read routes, so a DB
 * reset (or a newly committed app) self-heals without a restart.
 */
export function rehydrateApplicationsFromDisk(
  store: VyntheryxStore,
  config: Pick<AppConfig, 'applicationsDir'>,
  workspaceId?: string,
): RehydrateResult {
  const wsId = workspaceId || store.listWorkspaces()[0]?.id;
  if (!wsId) {
    return { workspaceId: null, scanned: 0, created: 0, existing: 0, skippedDeleted: 0, failed: 0 };
  }
  const diskApps = scanDiskApplications(config.applicationsDir);
  const existingSlugs = new Set(store.listApplications(wsId).map((a) => a.slug));
  const tombstones = new Set(store.listApplicationTombstoneSlugs(wsId));
  const settings = store.getWorkspaceSettings(wsId);
  const githubRepo = `${settings.githubOwner}/${settings.githubRepo}`;

  let created = 0;
  let existing = 0;
  let skippedDeleted = 0;
  let failed = 0;
  for (const disk of diskApps) {
    if (existingSlugs.has(disk.slug)) {
      existing++;
      continue;
    }
    if (tombstones.has(disk.slug)) {
      skippedDeleted++;
      continue;
    }
    try {
      const record = store.createApplication({
        workspaceId: wsId,
        name: disk.name,
        slug: disk.slug,
        description: disk.description,
        category: disk.category,
        language: disk.language,
        techStack: disk.techStack,
        rootPath: disk.rootPath,
        githubRepo,
        readmeMarkdown: disk.readmeMarkdown,
        createdAt: disk.createdAt ?? undefined,
      });
      store.updateApplication(record.id, {
        buildLog:
          `Rehydrated from applications/${disk.slug} on disk (manifest + README) ` +
          'after a database reset. Build/test status is pending because nothing ' +
          'has been re-verified in this database yet.',
      });
      created++;
    } catch {
      // One corrupted app must not crash recovery for every other app.
      failed++;
    }
  }
  return { workspaceId: wsId, scanned: diskApps.length, created, existing, skippedDeleted, failed };
}

export interface DeployableApplication {
  id: string;
  name: string;
  slug: string;
  language: string;
  buildStatus: string;
  testStatus: string;
  deploymentStatus: string;
  /** True only when a real local_isolated deploy could start it now. */
  deployable: boolean;
  reason: string;
}

/**
 * Honest deployability per application: the isolated runner needs a
 * server.mjs entrypoint and verified build+tests (deploy-manager gate).
 * Python SDKs/libraries on disk are listed with the real reason they
 * are not deployable web apps — never dressed up as deployments.
 */
export function listDeployableApplications(
  store: VyntheryxStore,
  workspaceId: string,
): DeployableApplication[] {
  return store.listApplications(workspaceId).map((app) => {
    const hasEntrypoint = fs.existsSync(path.join(app.rootPath, 'server.mjs'));
    const verified = app.buildStatus === 'passed' && app.testStatus === 'passed';
    const deployable = hasEntrypoint && verified;
    const reason = deployable
      ? 'server.mjs entrypoint present and build+tests passed; ready for local_isolated deploy.'
      : !hasEntrypoint
        ? `No server.mjs entrypoint (language: ${app.language}); this is a library/CLI on disk, not a deployable web app.`
        : `Entrypoint present but build=${app.buildStatus}, tests=${app.testStatus}; deployment gate requires both passed.`;
    return {
      id: app.id,
      name: app.name,
      slug: app.slug,
      language: app.language,
      buildStatus: app.buildStatus,
      testStatus: app.testStatus,
      deploymentStatus: app.deploymentStatus,
      deployable,
      reason,
    };
  });
}

/**
 * The one deployment that is always real on the hosted site: this
 * server itself. Render injects RENDER_EXTERNAL_URL into the running
 * service, so its presence is evidence — not a fabricated target.
 * Derived per-read (not stored), so it survives DB resets. Returns
 * null anywhere the env does not prove a hosted deployment.
 */
export function platformDeploymentTarget(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): DeploymentTargetDTO | null {
  const renderUrl = (env.RENDER_EXTERNAL_URL || '').trim();
  const publicUrl = (env.VYNTHERYX_PUBLIC_URL || '').trim();
  const liveUrl = renderUrl || publicUrl;
  if (!liveUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(liveUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const now = new Date().toISOString();
  return {
    id: 'platform-render',
    workspaceId,
    applicationId: 'vyntheryx-platform',
    provider: 'render',
    status: 'deployed',
    liveUrl: parsed.origin,
    healthHttpStatus: null,
    healthLatencyMs: null,
    note: renderUrl
      ? 'VYNTHERYX platform itself, live on Render (RENDER_EXTERNAL_URL injected by Render into this running service; health at /api/v1/health).'
      : 'VYNTHERYX platform itself at VYNTHERYX_PUBLIC_URL configured by the operator.',
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}
