import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  advancedFeatureEnabled,
  advancedStatus,
  appendFailureMemory,
  buildCodebaseIndex,
  diagnoseCiFailure,
  draftRelease,
  executedTestPathFor,
  generateTestFile,
  loadFailureMemory,
  multiRepoReport,
  planMission,
  recallSimilarFailures,
  reviewPullRequest,
  routeProvider,
  runDebate,
  scanSecurity,
  searchCodebase,
} from '../src/engine/advanced.js';

describe('advanced feature pack v1 (all 10)', () => {
  it('1 debate: weighted vote, security veto cannot be outvoted', () => {
    const ok = runDebate([
      { agent: 'software-architect', verdict: 'proceed', source: 'llm' },
      { agent: 'testing-agent', verdict: 'proceed', source: 'deterministic' },
      { agent: 'security-agent', verdict: 'proceed', source: 'deterministic' },
    ]);
    assert.equal(ok.decision, 'proceed');
    // No LLM signal: deterministic votes alone can never manufacture proceed/100.
    const decorative = runDebate([
      { agent: 'testing-agent', verdict: 'proceed', source: 'deterministic' },
      { agent: 'security-agent', verdict: 'proceed', source: 'deterministic' },
    ], { judgeScore: null });
    assert.equal(decorative.decision, 'revise');
    assert.ok(decorative.score < 100);
    assert.match(decorative.veto ?? '', /no LLM signal/);
    // Judge 30/100 forces revise even if every vote says proceed.
    const lowJudge = runDebate([
      { agent: 'software-architect', verdict: 'proceed', source: 'llm' },
      { agent: 'testing-agent', verdict: 'proceed', source: 'deterministic' },
    ], { judgeScore: 30 });
    assert.equal(lowJudge.decision, 'revise');
    assert.ok(lowJudge.score <= 24);
    const vetoed = runDebate(
      [
        { agent: 'software-architect', verdict: 'proceed' },
        { agent: 'testing-agent', verdict: 'proceed' },
        { agent: 'backend-agent', verdict: 'proceed' },
        { agent: 'security-agent', verdict: 'reject', reasons: ['secret leak'] },
      ],
      { judgeScore: 90 },
    );
    assert.notEqual(vetoed.decision, 'proceed');
    assert.match(vetoed.veto ?? '', /security/);
    assert.equal(runDebate([]).decision, 'revise');
  });

  it('2 codebase memory: offline index search + failure recall', () => {
    const index = buildCodebaseIndex([
      {
        path: 'apps/api/src/ai/gateway.ts',
        content: 'provider fallback circuit breaker rate limit cooldown\n'.repeat(4),
      },
      {
        path: 'apps/web/src/App.tsx',
        content: 'sidebar navigation workspace selector button\n'.repeat(4),
      },
    ]);
    const hits = searchCodebase(index, 'provider fallback rate limit', 2);
    assert.equal(hits[0].path, 'apps/api/src/ai/gateway.ts');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-adv-'));
    appendFailureMemory(dir, {
      task: 'Fix manifest cache invalidation',
      stage: 'tests',
      lesson: 'mtime check missed same-second writes; use size+mtime.',
    });
    const recalled = recallSimilarFailures(
      loadFailureMemory(dir),
      'manifest cache mtime',
      3,
    );
    assert.equal(recalled.length, 1);
    assert.match(recalled[0].lesson, /mtime/);
  });

  it('3 self-healing CI: diagnoses patterns, secret scan never auto-queues', () => {
    const test = diagnoseCiFailure('not ok 12 - manifest cache\n# fail 1');
    assert.equal(test.category, 'test-failure');
    assert.equal(test.safeToQueue, true);
    assert.ok(test.fixTask);
    const secret = diagnoseCiFailure('push protection: secret detected');
    assert.equal(secret.category, 'secret-scan');
    assert.equal(secret.safeToQueue, false);
    assert.equal(secret.fixTask, null);
    assert.equal(diagnoseCiFailure('something odd').category, 'unknown');
  });

  it('4 auto tests: generated file lands in an executed path', () => {
    assert.equal(
      executedTestPathFor('apps/api/src/engine/advanced.ts'),
      'apps/api/test/advanced.test.ts',
    );
    assert.equal(
      executedTestPathFor('agents/security-agent/src/agent.mjs'),
      'agents/security-agent/test/agent.test.mjs',
    );
    const generated = generateTestFile({
      modulePath: 'apps/api/src/engine/advanced.ts',
      source: 'export function runDebate() {}\nexport const X = 1;\n',
    });
    assert.deepEqual(generated.exports, ['runDebate', 'X']);
    assert.match(generated.content, /from '\.\.\/src\/engine\/advanced\.js'/);
    assert.match(generated.content, /node:test/);
  });

  it('5 security scanner: critical secrets flagged without showing value', () => {
    const fakeKey = 'gsk_' + 'A'.repeat(24);
    const scan = scanSecurity([
      { relativePath: 'src/config.ts', content: `const k = "${fakeKey}";` },
      { relativePath: 'src/run.ts', content: 'ev' + 'al(userInput);' },
      {
        relativePath: 'package.json',
        content: JSON.stringify({ dependencies: { left: 'latest' } }),
      },
    ]);
    assert.equal(scan.ok, false);
    assert.ok(scan.critical >= 1);
    assert.ok(scan.findings.some((f) => f.rule === 'eval'));
    assert.ok(scan.findings.some((f) => f.rule === 'unpinned-dependency'));
    assert.ok(!JSON.stringify(scan).includes(fakeKey));
    assert.equal(
      scanSecurity([{ relativePath: 'a.ts', content: 'export const a = 1;' }]).ok,
      true,
    );
  });

  it('6 PR reviewer: workflow + no-test risk, draft needs approval', () => {
    const review = reviewPullRequest({
      title: 'Big change',
      author: 'contributor',
      files: [
        { relativePath: '.github/workflows/ci.yml', content: 'name: ci\n' },
        { relativePath: 'apps/api/src/x.ts', content: 'export const x = 1;\n' },
      ],
    });
    assert.notEqual(review.verdict, 'proceed');
    assert.ok(review.riskScore >= 30);
    assert.equal(review.requiresApprovalToPost, true);
    assert.match(review.commentDraft, /operator approval/);
  });

  it('7 mission control: goal becomes ordered tasks with criteria', () => {
    const plan = planMission('Improve website dashboard security');
    assert.ok(plan.tasks.length >= 4);
    assert.ok(plan.tasks.every((t) => t.acceptanceCriteria.length > 0));
    assert.match(plan.summary, /Operator approval/);
  });

  it('8 multi-repo: health grades and attention list', () => {
    const now = new Date('2026-12-26T00:00:00Z').getTime();
    const report = multiRepoReport(
      [
        { fullName: 'o/healthy', pushedAt: '2026-12-25T00:00:00Z', openIssues: 1, hasLicense: true, hasReadme: true },
        { fullName: 'o/stale', pushedAt: '2025-01-01T00:00:00Z', openIssues: 20, hasLicense: false, hasReadme: false },
        { fullName: 'o/old', archived: true },
      ],
      now,
    );
    assert.equal(report.total, 3);
    assert.equal(report.archived, 1);
    assert.equal(report.needsAttention[0].fullName, 'o/stale');
  });

  it('9 smart router: complexity ordering inside free-first fallback', () => {
    const available = ['env_openai', 'env_groq', 'env_gemini', 'env_openrouter'];
    const low = routeProvider({
      title: 'Fix README typo',
      promptChars: 500,
      availableProviderIds: available,
    });
    assert.equal(low.complexity, 'low');
    assert.equal(low.preferredOrder[0], 'env_groq');
    assert.equal(low.maxTokens, 2048);
    const high = routeProvider({
      title: 'Security architecture migration',
      promptChars: 20000,
      availableProviderIds: available,
    });
    assert.equal(high.complexity, 'high');
    assert.ok(
      high.preferredOrder.indexOf('env_openai') <
        high.preferredOrder.indexOf('env_openrouter'),
    );
  });

  it('10 release manager: semver bump + grouped draft, approval required', () => {
    const release = draftRelease({
      currentVersion: 'v1.2.3',
      commits: ['feat: debate voting', 'fix: cache', 'security: scan'],
      dateIst: '2026-12-26',
    });
    assert.equal(release.version, 'v1.3.0');
    assert.match(release.notes, /### Features/);
    assert.match(release.notes, /### Security/);
    assert.equal(release.requiresApprovalToPublish, true);
  });

  it('opt-outs: per-feature and master switch', () => {
    assert.equal(advancedFeatureEnabled('debate', {}), true);
    assert.equal(
      advancedFeatureEnabled('debate', { VYNTHERYX_DEBATE: '0' }),
      false,
    );
    assert.equal(
      advancedFeatureEnabled('debate', { VYNTHERYX_ADVANCED: '0' }),
      false,
    );
    assert.equal(advancedStatus({}).length, 10);
  });

  it('API: status public, controls operator-only', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        reportsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-adv-api-')),
        apiToken: 'test-operator-token',
        envProviders: {
          groqApiKey: '',
          groqBaseUrl: 'https://api.groq.com/openai/v1',
          groqModel: 'openai/gpt-oss-120b',
          geminiApiKey: '',
          openaiApiKey: '',
          openaiBaseUrl: 'https://api.openai.com/v1',
          anthropicApiKey: '',
          ollamaBaseUrl: 'http://127.0.0.1:11434',
        },
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      const status = await app.inject({
        method: 'GET',
        url: '/api/v1/advanced/status',
      });
      assert.equal(status.statusCode, 200);
      assert.equal(status.json().features.length, 19);

      const denied = await app.inject({
        method: 'POST',
        url: '/api/v1/advanced/mission/plan',
        payload: { goal: 'test' },
      });
      assert.equal(denied.statusCode, 401);

      const allowed = await app.inject({
        method: 'POST',
        url: '/api/v1/advanced/mission/plan',
        headers: { authorization: 'Bearer test-operator-token' },
        payload: { goal: 'Improve dashboard' },
      });
      assert.equal(allowed.statusCode, 200);
      assert.ok(allowed.json().plan.tasks.length >= 3);
    } finally {
      await app.close();
    }
  });
});
