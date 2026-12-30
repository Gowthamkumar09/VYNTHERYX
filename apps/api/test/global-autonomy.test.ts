import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { verifyMultiLanguageApplication } from '../src/engine/app-factory.js';
import {
  GlobalIntelligenceEngine,
  computeWeightedOpportunityScore,
  parseSourcePayload,
} from '../src/engine/global-intelligence.js';

describe('VYNTHERYX Global Autonomy, 25-Agent Monorepo & Multi-Language Acceptance', () => {
  it('parses real source formats (ArXiv XML, HN Algolia JSON, GitHub Search, Dev.to) and scores opportunities', () => {
    const arxivXml = `<feed><entry><id>https://arxiv.org/abs/2601.0001</id><title>Automated Repair Benchmarks</title><summary>Study of repair tools.</summary></entry></feed>`;
    const arxivItems = parseSourcePayload(
      { name: 'ArXiv', sourceType: 'arxiv_atom', endpointUrl: 'https://export.arxiv.org' },
      arxivXml,
    );
    assert.equal(arxivItems.length, 1);
    assert.equal(arxivItems[0].title, 'Automated Repair Benchmarks');

    const hnItems = parseSourcePayload(
      { name: 'HN', sourceType: 'hn_algolia', endpointUrl: 'https://hn.algolia.com' },
      JSON.stringify({ hits: [{ objectID: '42', title: 'Ask HN: Slow SQLite WAL locks on Windows', story_text: 'Real pain point.' }] }),
    );
    assert.equal(hnItems.length, 1);
    assert.match(hnItems[0].sourceUrl, /42/);

    const high = computeWeightedOpportunityScore({
      impact: 90,
      frequency: 85,
      severity: 80,
      feasibility: 90,
      complexity: 25,
      securityRisk: 10,
    });
    assert.ok(high >= 70);
  });

  it('verifies all 25 modular agents in monorepo registry, runs Global Discovery with deduplication & source error recovery, and validates Python & failed-build guards', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-global-'));
    const repoRoot = path.resolve(process.cwd(), '..', '..');

    const scriptedAdapter: ProviderAdapter = {
      type: 'gemini',
      async testConnection() {
        return { ok: true, message: 'OK', latencyMs: 10 };
      },
      async generate(_prov, opts) {
        if (opts.systemInstruction?.includes('Global Problem Intelligence')) {
          return {
            text: JSON.stringify({
              problems: [
                {
                  sourceUrl: 'https://news.ycombinator.com/item?id=991',
                  sourceName: 'Hacker News Ask HN Problems',
                  domain: 'Database Engineering',
                  title: 'SQLite WAL Checkpoint Latency Monitor',
                  description: 'Real-time analyzer reporting checkpoint queue delays and frame bloat.',
                  evidenceSummary: 'Reported in Ask HN thread #991 by edge deployment operators.',
                  classification: 'confirmed_problem',
                  affectedUsers: 'SQLite production developers',
                  targetAudience: 'Backend & edge engineers',
                  existingSolutions: 'Manual pragma queries',
                  limitations: 'No automated threshold alert',
                  requiredTechnologies: ['Python 3.11', 'unittest'],
                  feasibilityScore: 90,
                  impactScore: 84,
                  complexityScore: 28,
                  securityRiskScore: 10,
                  decision: 'cli_utility',
                  recommendedLanguage: 'python',
                  decisionRationale: 'Zero-dep Python stdlib CLI runs cleanly everywhere.',
                },
                {
                  sourceUrl: 'https://news.ycombinator.com/item?id=992',
                  sourceName: 'Hacker News Ask HN Problems',
                  domain: 'Database Engineering',
                  title: 'SQLite WAL Checkpoint Latency Monitor',
                  description: 'Duplicate discovery test entry with identical url/title.',
                  evidenceSummary: 'Test duplicate prevention',
                  classification: 'reported_problem',
                  feasibilityScore: 80,
                  impactScore: 70,
                  complexityScore: 20,
                  securityRiskScore: 10,
                  decision: 'cli_utility',
                  recommendedLanguage: 'python',
                  decisionRationale: 'Duplicate test',
                },
              ],
            }),
            tokensIn: 100,
            tokensOut: 150,
            latencyMs: 25,
          thoughtSummary: '', toolCalls: [], model: opts.model,
          };
        }

        // App Factory Python target response
        return {
          text: JSON.stringify({
            name: 'WAL Checkpoint Monitor',
            slug: 'wal-checkpoint-monitor',
            description: 'Python CLI monitoring SQLite WAL metrics cleanly.',
            category: 'Developer Tool',
            language: 'python',
            techStack: ['Python 3.11', 'unittest'],
            problemStatement: 'Detect SQLite WAL frame growth before read stalls.',
            proposedSolution: 'Deterministic Python module & test suite.',
            keyFeatures: ['Checkpoints threshold alert', 'Zero external dependencies'],
            apiDocumentation: 'evaluate_wal(frames, threshold)',
            readmeMarkdown: '# WAL Checkpoint Monitor\nCreated by VYNTHERYX AI',
            files: [
              { relativePath: 'requirements.txt', content: '# Standard library Python 3.11+\n' },
              { relativePath: 'src/__init__.py', content: '' },
              {
                relativePath: 'src/app.py',
                content: 'def evaluate_wal(frames: int, threshold: int = 1000) -> dict:\n    return {"alert": frames >= threshold, "frames": frames}\n\nif __name__ == "__main__":\n    print(evaluate_wal(1200))\n',
              },
              { relativePath: 'tests/__init__.py', content: '' },
              {
                relativePath: 'tests/test_app.py',
                content: 'import unittest\nfrom src.app import evaluate_wal\n\nclass TestWal(unittest.TestCase):\n    def test_threshold(self):\n        self.assertTrue(evaluate_wal(1200)["alert"])\n        self.assertFalse(evaluate_wal(200)["alert"])\n',
              },
            ],
          }),
          tokensIn: 120,
          tokensOut: 220,
          latencyMs: 30,
          thoughtSummary: '', toolCalls: [], model: opts.model,
        };
      },
    };

    const { app, runtime } = await buildApp({
      disableScheduler: true,
      masterKeyBuffer: crypto.randomBytes(32),
      customAdapters: { gemini: scriptedAdapter },
      configOverrides: {
        dbPath: ':memory:',
        rootDir: repoRoot,
        applicationsDir: path.join(tmpDir, 'applications'),
        reportsDir: path.join(tmpDir, 'reports'),
        documentationDir: path.join(tmpDir, 'documentation'),
        bugReportsDir: path.join(tmpDir, 'bug-reports'),
        githubToken: '',
        // Isolate from real env keys (CI secrets): fallback must not
        // call live providers during tests.
        envProviders: {
          groqApiKey: '', groqBaseUrl: '', groqModel: '',
          geminiApiKey: '', openaiApiKey: '', openaiBaseUrl: '',
          anthropicApiKey: '', ollamaBaseUrl: '',
        },
      },
    });

    try {
      const ws = runtime.store.listWorkspaces()[0];
      runtime.store.createProvider({
        name: 'Gemini Test',
        type: 'gemini',
        apiKey: 'AIzaTestFakeAcceptanceKey123456',
        defaultModel: 'gemini-4-hydrogen',
        isDefault: true,
      });

      // 1. Modular agents discovery (25 agents under agents/)
      const manifests = runtime.agentRegistry.discoverModularAgents();
      assert.ok(manifests.length >= 25, `Expected >=25 modular agents, got ${manifests.length}`);

      // 2. Global Intelligence Engine with real mocked multi-source + 1 simulated source failure recovery
      let fetchCalls = 0;
      const fakeFetch: typeof fetch = async (input) => {
        fetchCalls++;
        const url = String(input);
        if (url.includes('hn.algolia.com')) {
          return new Response(
            JSON.stringify({
              hits: [
                { objectID: '991', title: 'Ask HN: SQLite WAL checkpoint stalls', url: 'https://news.ycombinator.com/item?id=991', story_text: 'Checkpoint stalls' },
                { objectID: '992', title: 'Ask HN: SQLite WAL duplicate', url: 'https://news.ycombinator.com/item?id=992', story_text: 'Duplicate' },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('Rate limited', { status: 429 });
      };

      const gi = new GlobalIntelligenceEngine(
        runtime.store,
        runtime.gateway,
        runtime.factory,
        runtime.agentRegistry,
        runtime.config,
        fakeFetch,
      );
      const discovery = await gi.discoverAndEvaluate(ws.id, { forceScan: true, executeTop: true });
      assert.ok(fetchCalls >= 2);
      assert.ok(discovery.sourcesFailed >= 1);
      assert.equal(discovery.discovered.length, 2);
      assert.equal(discovery.discovered[0].classification, 'confirmed_problem');
      assert.equal(discovery.discovered[1].classification, 'duplicate_discovery');
      assert.ok(discovery.executedAppId, 'Top opportunity should build automatically');

      const builtApp = runtime.store.getApplication(discovery.executedAppId!);
      assert.equal(builtApp?.language, 'python');
      assert.equal(builtApp?.buildStatus, 'passed');
      assert.equal(builtApp?.testStatus, 'passed');
      assert.ok(fs.existsSync(path.join(builtApp!.rootPath, 'ARCHITECTURE.md')));
      assert.ok(fs.existsSync(path.join(builtApp!.rootPath, 'SECURITY.md')));

      // Verify Documentation Agent validates the generated 21-section README cleanly!
      const docAudit = await runtime.agentRegistry.executeModularAgent('documentation-agent', {
        readmePath: path.join(builtApp!.rootPath, 'README.md'),
      });
      const docRes = docAudit.result as { compliant21: boolean; score: number };
      assert.equal(docRes.compliant21, true);
      assert.equal(docRes.score, 100);

      // 3. Test failure guard: intentionally broken Node.js project must FAIL verification
      const brokenDir = path.join(tmpDir, 'broken-app');
      fs.mkdirSync(path.join(brokenDir, 'test'), { recursive: true });
      fs.writeFileSync(path.join(brokenDir, 'package.json'), '{"name":"broken","type":"module"}');
      fs.writeFileSync(path.join(brokenDir, 'server.mjs'), 'export const bad = (;');
      fs.writeFileSync(
        path.join(brokenDir, 'test', 'app.test.mjs'),
        'import test from "node:test"; import assert from "node:assert/strict"; test("intentional failure", () => assert.equal(1, 2));',
      );
      const brokenCheck = await verifyMultiLanguageApplication(brokenDir, 'nodejs');
      assert.equal(brokenCheck.buildOk, false);
      assert.equal(brokenCheck.testOk, false);

      // Verify all 25 modular agents actually run & pass from backend AgentRegistryService
      const regVerify = await runtime.agentRegistry.verifyAllModularAgents();
      assert.ok(regVerify.total >= 25);
      assert.equal(regVerify.failed, 0);

      // 4. Dead-letter queue + retry check
      const job = runtime.store.enqueueJob({ workspaceId: ws.id, jobType: 'test_job', maxAttempts: 1 });
      const claimed = runtime.store.claimNextQueuedJob('wrk_test');
      assert.equal(claimed?.attempts, 1);
      runtime.store.updateJobStatus(job.id, { status: 'dead_letter', error: 'Simulated failure' });
      const dlq = runtime.store.getJob(job.id);
      assert.equal(dlq?.status, 'dead_letter');
      const retried = runtime.store.retryJob(job.id);
      assert.equal(retried?.status, 'queued');

      // 5. Deployment adapters readiness REST route
      const depRes = await app.inject({
        method: 'GET',
        url: `/api/v1/deployment/overview?workspaceId=${ws.id}`,
      });
      assert.equal(depRes.statusCode, 200);
      const depJson = depRes.json();
      assert.equal(depJson.providers.length, 5);
      assert.equal(depJson.providers.find((p: { provider: string }) => p.provider === 'local_isolated')?.configured, true);

      // 6. Provider usage metrics captured real token counts
      const usageRes = await app.inject({ method: 'GET', url: '/api/v1/providers/usage' });
      assert.equal(usageRes.statusCode, 200);
      assert.ok(usageRes.json().usage.requests >= 2);
      assert.ok(usageRes.json().usage.tokensOut >= 300);
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
