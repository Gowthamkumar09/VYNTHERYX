import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CreateApplicationInput,
  GeneratedApplicationDTO,
} from '@vyntrix/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { AppConfig } from '../config.js';
import type { VyntrixStore } from '../db/repositories.js';
import type { AppRunner } from './app-runner.js';

const execFileAsync = promisify(execFile);

interface GeneratedAppBlueprint {
  name: string;
  slug: string;
  description: string;
  category: string;
  techStack: string[];
  readmeMarkdown: string;
  files: Array<{
    relativePath: string;
    content: string;
  }>;
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || `vyntrix-app-${Date.now().toString(36)}`;
}

function safeResolveChildPath(rootDir: string, relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(rootDir, normalized);
  if (!resolved.startsWith(path.resolve(rootDir) + path.sep)) {
    throw new Error(`Unsafe generated file path rejected: ${relPath}`);
  }
  return resolved;
}

export async function verifyNodeApplication(appRoot: string): Promise<{
  buildOk: boolean;
  buildLog: string;
  testOk: boolean;
  testLog: string;
}> {
  const buildLogs: string[] = [];
  let buildOk = true;

  const pkgPath = path.join(appRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    buildOk = false;
    buildLogs.push('ERROR: package.json missing.');
  } else {
    try {
      JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      buildLogs.push('package.json valid JSON.');
    } catch (err) {
      buildOk = false;
      buildLogs.push(
        `ERROR: Invalid package.json: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Syntax check all .js / .mjs files
  const collectScripts = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectScripts(full));
      else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.js')) {
        out.push(full);
      }
    }
    return out;
  };

  const scripts = collectScripts(appRoot);
  if (scripts.length === 0) {
    buildOk = false;
    buildLogs.push('ERROR: No executable JavaScript/ESM files found.');
  }
  for (const script of scripts) {
    try {
      await execFileAsync(process.execPath, ['--check', script], {
        timeout: 15000,
      });
      buildLogs.push(`Syntax OK: ${path.relative(appRoot, script)}`);
    } catch (err) {
      buildOk = false;
      const e = err as { stderr?: string; message?: string };
      buildLogs.push(
        `Syntax ERROR in ${path.relative(appRoot, script)}: ${e.stderr || e.message}`,
      );
    }
  }

  // Run automated tests in isolated child process
  const testDir = path.join(appRoot, 'test');
  let testOk = false;
  let testLog = '';
  if (!fs.existsSync(testDir)) {
    testOk = false;
    testLog = 'ERROR: test/ directory missing.';
  } else {
    const testFiles = fs
      .readdirSync(testDir)
      .filter((f) => f.endsWith('.test.mjs') || f.endsWith('.test.js'))
      .map((f) => path.join(testDir, f));
    if (testFiles.length === 0) {
      testOk = false;
      testLog = 'ERROR: No *.test.mjs test files found inside test/.';
    } else {
      try {
        const { stdout, stderr } = await execFileAsync(
          process.execPath,
          ['--test', ...testFiles],
          { cwd: appRoot, timeout: 30000 },
        );
        testOk = true;
        testLog = `${stdout}\n${stderr}`.trim();
      } catch (err) {
        testOk = false;
        const e = err as { stdout?: string; stderr?: string; message?: string };
        testLog = `${e.stdout || ''}\n${e.stderr || e.message || ''}`.trim();
      }
    }
  }

  return {
    buildOk,
    buildLog: buildLogs.join('\n'),
    testOk,
    testLog,
  };
}

export class AutonomousAppFactory {
  constructor(
    private readonly store: VyntrixStore,
    private readonly gateway: ModelGateway,
    private readonly config: AppConfig,
    private readonly runner: AppRunner,
  ) {}

  async generateApplication(
    input: CreateApplicationInput,
  ): Promise<GeneratedApplicationDTO> {
    const settings = this.store.getWorkspaceSettings(input.workspaceId);
    const githubRepo = `${settings.githubOwner}/${settings.githubRepo}`;

    const blueprintRes = await this.gateway.generateJson<GeneratedAppBlueprint>({
      providerId: input.providerId,
      model: input.model,
      temperature: 0.25,
      systemInstruction: [
        'You are the VYNTRIX Autonomous Application Factory (coordinating Software Architect, Backend Developer, Frontend Developer, Database Engineer, Testing Engineer, and Documentation Agent).',
        '',
        'Generate a COMPLETE, SELF-CONTAINED, WORKING full-stack Node.js >= 24 ESM web application with ZERO third-party npm dependencies (use only built-in Node.js modules: node:http, node:fs, node:path, node:url, node:sqlite, node:crypto, node:test, node:assert/strict).',
        '',
        'Mandatory files inside "files":',
        '1. "package.json" — valid JSON with "type": "module", "scripts": { "start": "node server.mjs", "test": "node --test test/app.test.mjs" }.',
        '2. "server.mjs" — exports createServer({ dbPath }) for isolated testing AND starts listening on process.env.PORT || 3000 and process.env.HOST || "127.0.0.1" ONLY when executed as main entrypoint (import.meta.url === pathToFileURL(process.argv[1]).href). Must expose:',
        '   - GET /health -> 200 JSON { "status": "ok", "app": "..." }',
        '   - GET / -> serves public/index.html',
        '   - Real CRUD/domain API routes backed by DatabaseSync from node:sqlite.',
        '3. "public/index.html" — rich, responsive, sleek dark UI (vanilla HTML + modern CSS + real fetch() calling /api/... routes so every button, form, filter, and list works end-to-end).',
        '4. "test/app.test.mjs" — uses node:test and node:assert/strict to import createServer with :memory: SQLite, listen on ephemeral port 0, make real fetch() HTTP requests to /health and the CRUD API endpoints, verify database persistence, and close the server cleanly.',
        '5. "vyntrix.meta.json" — JSON metadata declaring { "createdBy": "VYNTRIX AI", "name": "...", "category": "..." }.',
        '',
        'Ensure readmeMarkdown includes installation instructions, architecture overview, API endpoints, and clearly states: "Created by VYNTRIX AI".',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: [
            `Build Request: ${input.prompt}`,
            `Category: ${input.category}`,
            input.appName ? `Requested App Name: ${input.appName}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          slug: { type: 'string' },
          description: { type: 'string' },
          category: { type: 'string' },
          techStack: { type: 'array', items: { type: 'string' } },
          readmeMarkdown: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                relativePath: { type: 'string' },
                content: { type: 'string' },
              },
              required: ['relativePath', 'content'],
            },
          },
        },
        required: [
          'name',
          'slug',
          'description',
          'category',
          'techStack',
          'readmeMarkdown',
          'files',
        ],
      },
    });

    const bp = blueprintRes.data;
    const baseSlug = sanitizeSlug(bp.slug || bp.name);
    let uniqueSlug = baseSlug;
    let suffix = 2;
    while (fs.existsSync(path.join(this.config.applicationsDir, uniqueSlug))) {
      uniqueSlug = `${baseSlug}-${suffix++}`;
    }

    const appRoot = path.join(this.config.applicationsDir, uniqueSlug);
    fs.mkdirSync(appRoot, { recursive: true });

    for (const file of bp.files) {
      const target = safeResolveChildPath(appRoot, file.relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content, 'utf8');
    }

    const readmeContent = bp.readmeMarkdown.includes('Created by VYNTRIX AI')
      ? bp.readmeMarkdown
      : `${bp.readmeMarkdown.trim()}\n\n---\n*Created by VYNTRIX AI*\n`;
    fs.writeFileSync(path.join(appRoot, 'README.md'), readmeContent, 'utf8');

    const metaPath = path.join(appRoot, 'vyntrix.meta.json');
    if (!fs.existsSync(metaPath)) {
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            createdBy: 'VYNTRIX AI',
            name: bp.name,
            slug: uniqueSlug,
            category: bp.category || input.category,
            techStack: bp.techStack,
            createdAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    }

    let appRecord = this.store.createApplication({
      workspaceId: input.workspaceId,
      name: input.appName?.trim() || bp.name,
      slug: uniqueSlug,
      description: bp.description,
      category: bp.category || input.category,
      techStack: bp.techStack,
      rootPath: appRoot,
      githubRepo,
      readmeMarkdown: readmeContent,
    });

    if (input.thinkspaceLabId) {
      this.store.markLabConverted(input.thinkspaceLabId, appRecord.id);
    }

    // Run real syntax check + isolated test execution
    const verification = await verifyNodeApplication(appRoot);

    appRecord = this.store.updateApplication(appRecord.id, {
      buildStatus: verification.buildOk ? 'passed' : 'failed',
      buildLog: verification.buildLog,
      testStatus: verification.testOk ? 'passed' : 'failed',
      testLog: verification.testLog,
    })!;

    // Automatically record real bug reports if verification failed
    if (!verification.buildOk || !verification.testOk) {
      this.store.createBugReport({
        workspaceId: input.workspaceId,
        applicationId: appRecord.id,
        applicationName: appRecord.name,
        title: !verification.buildOk
          ? 'Generated Application Build / Syntax Defect'
          : 'Automated Test Suite Failure',
        severity: 'high',
        category: !verification.buildOk ? 'build' : 'test_failure',
        affectedFiles: ['server.mjs', 'test/app.test.mjs'],
        rootCause: 'Detected automatically during post-generation build & test verification.',
        evidence: `${verification.buildLog}\n\n${verification.testLog}`.trim(),
        status: 'open',
      });
    } else if (input.autoStartPreview) {
      try {
        await this.runner.startApp(appRecord.id);
        appRecord = this.store.getApplication(appRecord.id)!;
      } catch {
        // Runner logs failure state cleanly into DB
        appRecord = this.store.getApplication(appRecord.id)!;
      }
    }

    this.store.appendExecutionEvent({
      workspaceId: input.workspaceId,
      sourceType: 'factory',
      sourceId: appRecord.id,
      eventType: 'factory.application.created',
      payload: {
        slug: appRecord.slug,
        buildStatus: appRecord.buildStatus,
        testStatus: appRecord.testStatus,
        deploymentStatus: appRecord.deploymentStatus,
      },
    });

    return appRecord;
  }

  listAppFiles(appId: string): Array<{ path: string; size: number }> {
    const app = this.store.getApplication(appId);
    if (!app || !fs.existsSync(app.rootPath)) return [];
    const results: Array<{ path: string; size: number }> = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          const stat = fs.statSync(full);
          results.push({
            path: path.relative(app.rootPath, full).replace(/\\/g, '/'),
            size: stat.size,
          });
        }
      }
    };
    walk(app.rootPath);
    return results.sort((a, b) => a.path.localeCompare(b.path));
  }

  readAppFile(appId: string, relPath: string): string {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');
    const resolved = safeResolveChildPath(app.rootPath, relPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${relPath}`);
    }
    return fs.readFileSync(resolved, 'utf8');
  }
}
