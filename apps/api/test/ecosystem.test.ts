import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import type {
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../src/ai/types.js';
import { computeNextIstRun, getIstParts } from '../src/engine/scheduler.js';
import { computeReadmeSeoScore } from '../src/engine/growth-engine.js';

const GENERATED_SERVER_MJS = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createServer({ dbPath = process.env.DB_PATH || ':memory:' } = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, amount REAL NOT NULL)');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', app: 'ledger-pulse' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/expenses') {
      const rows = db.prepare('SELECT * FROM expenses ORDER BY id DESC').all();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ expenses: rows }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/expenses') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        const info = db.prepare('INSERT INTO expenses (title, amount) VALUES (?, ?)').run(parsed.title || 'Item', Number(parsed.amount || 0));
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: Number(info.lastInsertRowid) }));
      });
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  return { server, close: () => new Promise((r) => { server.close(() => { db.close(); r(); }); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createServer();
  server.listen(port, host, () => console.log('Listening on ' + port));
}
`;

const GENERATED_TEST_MJS = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';

test('LedgerPulse API persists expenses', async () => {
  const app = createServer({ dbPath: ':memory:' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const h = await fetch('http://127.0.0.1:' + port + '/health');
  assert.equal(h.status, 200);
  const createRes = await fetch('http://127.0.0.1:' + port + '/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Cloud GPU', amount: 120 }),
  });
  assert.equal(createRes.status, 201);
  const listRes = await fetch('http://127.0.0.1:' + port + '/api/expenses');
  const data = await listRes.json();
  assert.equal(data.expenses.length, 1);
  assert.equal(data.expenses[0].title, 'Cloud GPU');
  await app.close();
});
`;

class EcosystemTestAdapter implements ProviderAdapter {
  async testConnection(): Promise<ProviderTestResult> {
    return { ok: true, latencyMs: 4, message: 'OK' };
  }

  async generate(
    _provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    const sys = options.systemInstruction || '';

    if (sys.includes('Innovation Lab')) {
      return {
        text: JSON.stringify({
          problemDiscovery: 'Remote teams lack automated expense forecasting.',
          solutionDirections: [
            {
              title: 'SQLite Local-First Ledger',
              summary: 'Fast zero-ops ledger with instant forecasting.',
              stack: ['Node.js', 'SQLite', 'HTML'],
              pros: ['Zero setup', 'ACID persistent'],
              cons: ['Single-node storage'],
            },
          ],
          roleContributions: [
            {
              role: 'The Innovator',
              stance: 'Proposes predictive burn-rate alerts.',
              keyPoints: ['Automated anomaly alerts'],
              concernsOrRisks: ['Forecast drift'],
              recommendation: 'Ship anomaly threshold alerts in v1.',
            },
            {
              role: 'The Final Decision Agent',
              stance: 'Approves SQLite Local-First MVP.',
              keyPoints: ['Fast verification'],
              concernsOrRisks: ['Backups needed'],
              recommendation: 'Build LedgerPulse MVP immediately.',
            },
          ],
          feasibility: {
            technicalFeasibility: 92,
            marketUtility: 88,
            implementationComplexity: 85,
            securityReadiness: 90,
            overallScore: 89,
            criteriaNotes: [
              { criterion: 'Architecture', score: 92, rationale: 'Clean modular REST + SQLite.' },
            ],
          },
          finalRecommendation: 'Build LedgerPulse expense tracker.',
          implementationRoadmap: ['Build SQLite API', 'Add UI', 'Run integration tests'],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 40,
        tokensOut: 60,
        latencyMs: 5,
        model: options.model,
      };
    }

    if (sys.includes('Autonomous Application Factory')) {
      return {
        text: JSON.stringify({
          name: 'LedgerPulse',
          slug: 'ledger-pulse',
          description: 'Lightweight real-time expense tracking web application.',
          category: 'Finance Application',
          techStack: ['Node.js 24', 'node:sqlite', 'HTML/CSS'],
          readmeMarkdown:
            '# LedgerPulse\n\nLedgerPulse is an autonomous, zero-dependency Node.js 24 and SQLite financial ledger built for remote engineering teams.\n\n## Installation\nRun `node server.mjs` inside the application directory.\n\n## API & Usage\nPOST `/api/expenses` with `{ title, amount }` and GET `/api/expenses` for persistent SQLite storage.\n\n## Verification & Tests\nRun `node --test` to verify database persistence and endpoint behavior.\n\nCreated by VYNTHERYX AI',
          files: [
            {
              relativePath: 'package.json',
              content: JSON.stringify(
                {
                  name: 'ledger-pulse',
                  version: '1.0.0',
                  type: 'module',
                  scripts: { start: 'node server.mjs', test: 'node --test test/app.test.mjs' },
                },
                null,
                2,
              ),
            },
            { relativePath: 'server.mjs', content: GENERATED_SERVER_MJS },
            {
              relativePath: 'public/index.html',
              content: '<!doctype html><html><body><h1>LedgerPulse</h1></body></html>',
            },
            { relativePath: 'test/app.test.mjs', content: GENERATED_TEST_MJS },
          ],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 50,
        tokensOut: 120,
        latencyMs: 10,
        model: options.model,
      };
    }

    if (sys.includes('Debugging Engineer Agent')) {
      return {
        text: JSON.stringify({
          rootCause: 'Injected syntax error in server.mjs',
          proposedRepair: 'Restore valid server.mjs implementation.',
          patches: [{ relativePath: 'server.mjs', content: GENERATED_SERVER_MJS }],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 30,
        tokensOut: 50,
        latencyMs: 5,
        model: options.model,
      };
    }

    if (sys.includes('Idea Intelligence Agent')) {
      return {
        text: JSON.stringify({
          appName: 'DailyOps Pulse',
          category: 'Productivity Tool',
          prompt: 'Build DailyOps Pulse tracker.',
          utilityRationale: 'Helps developers track daily deliverables.',
          uniquenessNotes: 'Distinct from existing portfolio.',
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 20,
        tokensOut: 30,
        latencyMs: 4,
        model: options.model,
      };
    }

    if (sys.includes('Developer Growth Strategist')) {
      return {
        text: JSON.stringify({
          seoDescription: 'Fast zero-dependency Node.js + SQLite expense ledger.',
          topics: ['nodejs', 'sqlite', 'finance', 'vyntheryx'],
          readmeRecommendations: ['Add screenshot preview'],
          targetCommunities: [
            {
              platform: 'Reddit',
              community: 'r/node',
              audienceFit: 'Node.js builders',
              postingRules: 'Include technical architecture & benchmark notes.',
            },
          ],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 25,
        tokensOut: 35,
        latencyMs: 4,
        model: options.model,
      };
    }

    if (sys.includes('Developer Marketing Lead')) {
      return {
        text: JSON.stringify({
          items: [
            {
              channel: 'linkedin',
              title: 'Launching LedgerPulse',
              bodyMarkdown: 'Built LedgerPulse using Node.js 24 & built-in SQLite.',
              hashtags: ['nodejs', 'opensource'],
            },
            {
              channel: 'devto',
              title: 'Zero-Dependency SQLite Web Apps',
              bodyMarkdown: 'How LedgerPulse works under the hood.',
              hashtags: ['webdev'],
            },
          ],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 25,
        tokensOut: 40,
        latencyMs: 4,
        model: options.model,
      };
    }

    return {
      text: 'Demo walkthrough script for LedgerPulse.',
      thoughtSummary: '',
      toolCalls: [],
      tokensIn: 10,
      tokensOut: 15,
      latencyMs: 3,
      model: options.model,
    };
  }
}

describe('VYNTHERYX Full Ecosystem (Factory, Runner, Bug Repair, Scheduler, Growth)', () => {
  it('computes IST schedule times and README SEO score deterministically', () => {
    const ist = getIstParts(new Date('2026-12-18T00:15:00Z')); // 05:45 IST
    assert.equal(ist.dateIst, '2026-12-18');
    assert.equal(ist.hour, 5);
    assert.equal(ist.minute, 45);
    const next = computeNextIstRun(6, 0, new Date('2026-12-18T00:15:00Z'));
    assert.match(next, /2026-12-18 06:00 IST/);

    const seo = computeReadmeSeoScore(
      '# App\n\n## Installation\nSetup steps...\n\n## API Usage & Examples\nGET /health\n\n## Tests\nnode --test\n\n' +
        'a'.repeat(300) +
        '\nCreated by VYNTHERYX AI',
    );
    assert.equal(seo.score, 100);
  });

  it('executes Innovation Lab, App Factory, live preview HTTP check, bug scan + autonomous repair, scheduler, and Growth Engine', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-eco-'));
    const { app, runtime } = await buildApp({
      disableScheduler: true,
      masterKeyBuffer: crypto.randomBytes(32),
      configOverrides: {
        dbPath: ':memory:',
        rootDir: tempRoot,
        applicationsDir: path.join(tempRoot, 'applications'),
        reportsDir: path.join(tempRoot, 'reports'),
        documentationDir: path.join(tempRoot, 'documentation'),
        bugReportsDir: path.join(tempRoot, 'bug-reports'),
        githubToken: '',
        // Isolate from real env keys (CI secrets): fallback must not
        // call live providers during tests.
        envProviders: {
          groqApiKey: '', groqBaseUrl: '', groqModel: '',
          geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: '',
          anthropicApiKey: '', ollamaBaseUrl: '',
        },
      },
      customAdapters: {
        gemini: new EcosystemTestAdapter(),
      },
    });

    try {
      const ws = runtime.store.listWorkspaces()[0];
      runtime.store.createProvider({
        name: 'Test Gemini',
        type: 'gemini',
        apiKey: 'test-key',
        defaultModel: 'gemini-4-hydrogen',
        isDefault: true,
      });

      // 1. Innovation Lab
      const ts = runtime.store.listThinkSpaces(ws.id)[0];
      const lab = await runtime.thinkspaceAI.runInnovationLab({
        thinkspaceId: ts.id,
        idea: 'Remote startup expense ledger',
      });
      assert.equal(lab.feasibility.overallScore, 89);
      assert.ok(lab.roleContributions.length >= 2);

      // 2. App Factory generates real runnable app, runs node --test, and starts live preview!
      const generated = await runtime.factory.generateApplication({
        workspaceId: ws.id,
        prompt: 'Build LedgerPulse expense tracker',
        category: 'Finance Application',
        autoStartPreview: true,
        thinkspaceLabId: lab.id,
      });
      assert.equal(generated.buildStatus, 'passed');
      assert.equal(generated.testStatus, 'passed');
      assert.equal(generated.deploymentStatus, 'running_local');
      assert.ok(generated.previewUrl);

      // Probe the REAL running generated app over HTTP!
      const liveHealth = await fetch(`${generated.previewUrl}/health`);
      assert.equal(liveHealth.status, 200);
      const liveJson = (await liveHealth.json()) as { status: string };
      assert.equal(liveJson.status, 'ok');

      await runtime.runner.stopApp(generated.id);

      // 3. Inject a real syntax bug -> Bug Intelligence detects it -> Debugging Engineer repairs & verifies!
      fs.writeFileSync(
        path.join(generated.rootPath, 'server.mjs'),
        'export const broken = {{{;',
        'utf8',
      );
      const scan = await runtime.bugEngine.scanApplication(generated.id);
      assert.equal(scan.buildOk, false);
      assert.ok(scan.bugsDetected.length >= 1);

      const repaired = await runtime.bugEngine.repairBug(scan.bugsDetected[0].id);
      assert.equal(repaired.status, 'resolved');

      // 4. Trigger Daily Scheduler manually and verify report written to disk & DB
      const schedRun = await runtime.scheduler.executeDailyMission(ws.id, 'manual');
      assert.equal(schedRun.status, 'completed');
      assert.ok(schedRun.reportId);
      assert.equal(runtime.store.listEngineeringReports(ws.id).length, 1);

      // 5. Growth Engine: visibility, campaign, real SVG assets, honest analytics
      const profile = await runtime.growth.optimizeVisibility(generated.id);
      assert.equal(profile.readmeScore, 100);
      const camp = await runtime.growth.generateLaunchCampaign(generated.id);
      assert.equal(camp.length, 2);
      assert.equal(camp[0].approvalStatus, 'pending_approval');

      const assets = await runtime.growth.generateStudioAssets(generated.id);
      assert.equal(assets.length, 3);
      assert.ok(assets[0].content.includes('<svg'));

      const snap = await runtime.growth.captureAnalyticsSnapshot(generated.id);
      assert.equal(snap.connected, false);
      assert.match(snap.note, /configure GITHUB_TOKEN/i);
    } finally {
      await app.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
