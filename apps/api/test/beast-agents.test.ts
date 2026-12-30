import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPatchGuardrails } from '../src/engine/patch-guardrails.js';
import { scoreAgentEval, summariseEvals } from '../src/engine/agent-evals.js';
import {
  buildSharedMemory,
  filterDuplicateTasks,
  isDuplicateTitle,
} from '../src/engine/shared-memory.js';
import {
  CORE_AGENTS,
  CORE_AGENT_SLUGS,
  coreAgentMaxCalls,
  coreAgentsEnabled,
  formatCoreAgentGuidance,
  runCoreAgent,
  runCoreAgentSafely,
  runCoreAgentsSequentially,
  selectCoreAgentSlug,
  type CoreAgentGateway,
} from '../src/engine/core-agents.js';

test('guardrails reject the three audited bot-commit patterns', () => {
  const unwiredTest = checkPatchGuardrails([
    { relativePath: 'tests/cpp_engineer_malformed_test.cpp', content: '#include <gtest/gtest.h>' },
  ]);
  assert.equal(unwiredTest.ok, false);
  assert.equal(unwiredTest.violations[0].rule, 'unexecuted-test-file');

  const unbounded = checkPatchGuardrails([
    {
      relativePath: 'agents/ai-ml-engineer/src/agent.mjs',
      content:
        "import { readFile } from 'fs/promises';\nconst cache = new Map();\nexport async function loadModel(modelPath) { cache.set(modelPath, await readFile(modelPath, 'utf8')); return cache.get(modelPath); }",
    },
  ]);
  assert.equal(unbounded.ok, false);
  assert.ok(unbounded.violations.some((v) => v.rule === 'unbounded-cache'));
  assert.ok(unbounded.violations.some((v) => v.rule === 'arbitrary-file-read'));

  const secretLog = checkPatchGuardrails([
    {
      relativePath: 'agents/backend-agent/src/agent.mjs',
      content: 'console.debug(`Accessed env ${key}=${maskValue(raw)}`);',
    },
  ]);
  assert.equal(secretLog.ok, false);
  assert.equal(secretLog.violations[0].rule, 'secret-logging');
});

test('guardrails allow executed tests, bounded caches and guarded reads', () => {
  const ok = checkPatchGuardrails([
    { relativePath: 'apps/api/test/example.test.ts', content: 'test("x", () => {});' },
    { relativePath: 'agents/security-agent/test/agent.test.mjs', content: 'test("x", () => {});' },
    { relativePath: 'applications/demo/tests/test_app.py', content: 'def test_x(): pass' },
    {
      relativePath: 'agents/ai-ml-engineer/src/agent.mjs',
      content:
        'const cache = createBoundedCache({ maxEntries: 8, ttlMs: 60000 });\nconst root = path.resolve(allowedDir);\nif (!resolved.startsWith(root + path.sep)) throw new Error("outside");\nawait readFile(resolved);',
    },
  ]);
  assert.equal(ok.ok, true, JSON.stringify(ok.violations));
});

test('evals score guardrails and tests above token spend', () => {
  const good = scoreAgentEval({
    agent: 'security-agent',
    taskTitle: 'Harden env handling',
    guardrailsOk: true,
    testsPassed: true,
    shipped: true,
    tokensIn: 1000,
    tokensOut: 500,
  });
  assert.ok(good.score >= 90);
  assert.equal(good.grade, 'A');
  const bad = scoreAgentEval({
    agent: 'cpp-engineer',
    taskTitle: 'Add unwired test',
    guardrailsOk: false,
    guardrailViolations: 1,
    testsPassed: null,
    shipped: false,
    tokensIn: 9000,
    tokensOut: 9000,
  });
  assert.ok(bad.score < 40);
  assert.match(summariseEvals([good, bad]), /Average patch score/);
});

test('shared memory dedupes duplicate proposals like issues #4/#5', () => {
  const memory = buildSharedMemory({
    reports: [
      {
        summaryMarkdown: 'report',
        items: [
          { title: 'Consolidate 25 Modular Agents into VYNTHERYX Monorepo', stage: 'verified' },
          { title: 'Cache expensive file reads', stage: 'failed' },
        ],
      },
    ],
    openIssueTitles: ['Enforce input validation in GitHub routes'],
  });
  assert.equal(
    isDuplicateTitle(
      '[FEATURE] Consolidate 25 modular agents into VYNTHERYX monorepo & add discovery',
      memory.recentTaskTitles,
    ),
    true,
  );
  const { kept, skipped } = filterDuplicateTasks(
    [
      { title: 'Consolidate 25 Modular Agents into VYNTHERYX Monorepo' },
      { title: 'Add eval harness for agents' },
      { title: 'Add eval harness for agents' },
    ],
    memory,
  );
  assert.equal(kept.length, 1);
  assert.equal(skipped.length, 2);
  assert.deepEqual(memory.failedTaskTitles, ['Cache expensive file reads']);
});

function mockGateway(verdict = 'proceed'): CoreAgentGateway & { calls: number } {
  const gw = {
    calls: 0,
    async generateJson<T>() {
      gw.calls++;
      return {
        data: {
          summary: 'Looks sound.',
          verdict,
          risks: [],
          nextSteps: ['Ship it'],
        } as T,
        raw: { tokensIn: 400, tokensOut: 120 },
      };
    },
  };
  return gw;
}

test('core agents: five defined, structured output, guardrail override', async () => {
  assert.deepEqual([...CORE_AGENT_SLUGS].sort(), [
    'backend-agent',
    'research-agent',
    'security-agent',
    'software-architect',
    'testing-agent',
  ]);
  for (const slug of CORE_AGENT_SLUGS) {
    assert.ok(CORE_AGENTS[slug].tools.length >= 2);
    assert.ok(CORE_AGENTS[slug].maxTokens <= 2048);
  }
  const gw = mockGateway('proceed');
  const clean = await runCoreAgent(gw, 'security-agent', 'Review patch', {
    patchFiles: [{ relativePath: 'apps/api/test/x.test.ts', content: 'test("x",()=>{});' }],
  });
  assert.equal(clean.output.verdict, 'proceed');

  const dirty = await runCoreAgent(gw, 'security-agent', 'Review patch', {
    patchFiles: [
      { relativePath: 'tests/unwired_test.cpp', content: '#include <gtest/gtest.h>' },
    ],
  });
  // LLM said proceed; deterministic guardrails override to revise.
  assert.equal(dirty.output.verdict, 'revise');
  assert.ok(dirty.deterministicFindings.some((f) => f.includes('unexecuted-test-file')));
});

test('core agents run sequentially (free-tier token budget)', async () => {
  const order: string[] = [];
  const gw: CoreAgentGateway = {
    async generateJson<T>(options: { systemInstruction?: string }) {
      order.push(options.systemInstruction?.match(/VYNTHERYX (.+?)\./)?.[1] ?? '?');
      await new Promise((r) => setTimeout(r, 5));
      return {
        data: { summary: 'ok', verdict: 'proceed', risks: [], nextSteps: [] } as T,
        raw: { tokensIn: 10, tokensOut: 10 },
      };
    },
  };
  const results = await runCoreAgentsSequentially(
    gw,
    ['research-agent', 'testing-agent'],
    'Task',
  );
  assert.equal(results.length, 2);
  assert.deepEqual(order, ['Research Agent', 'Testing Engineer']);
});

test('core agent live wiring: selection covers all five, opt-out and cap', () => {
  assert.equal(selectCoreAgentSlug({ category: 'security' }), 'security-agent');
  assert.equal(selectCoreAgentSlug({ category: 'testing' }), 'testing-agent');
  assert.equal(selectCoreAgentSlug({ category: 'documentation' }), 'research-agent');
  assert.equal(selectCoreAgentSlug({ category: 'enhancement' }), 'software-architect');
  assert.equal(selectCoreAgentSlug({ category: 'bug' }), 'backend-agent');
  // Assigned agent wins over category.
  assert.equal(
    selectCoreAgentSlug({ category: 'bug', assignedAgent: 'security-agent' }),
    'security-agent',
  );
  assert.equal(coreAgentsEnabled({}), true);
  assert.equal(coreAgentsEnabled({ VYNTHERYX_CORE_AGENTS: '0' }), false);
  assert.equal(coreAgentMaxCalls({}), 5);
  assert.equal(coreAgentMaxCalls({ VYNTHERYX_CORE_AGENT_MAX_CALLS: '99' }), 10);
  assert.equal(coreAgentMaxCalls({ VYNTHERYX_CORE_AGENT_MAX_CALLS: '-3' }), 0);
});

test('core agent safely: guidance formatted, failure/timeout non-blocking', async () => {
  const ok = await runCoreAgentSafely(mockGateway('revise'), 'backend-agent', 'Task');
  assert.ok(ok);
  const guidance = formatCoreAgentGuidance(ok);
  assert.match(guidance, /Backend Developer, verdict=revise/);
  assert.match(guidance, /Next steps: Ship it/);

  const failing: CoreAgentGateway = {
    async generateJson() {
      throw new Error('provider down');
    },
  };
  assert.equal(await runCoreAgentSafely(failing, 'backend-agent', 'Task'), null);

  const hanging: CoreAgentGateway = {
    async generateJson() {
      await new Promise((r) => setTimeout(r, 200));
      return {
        data: { summary: 'late', verdict: 'proceed', risks: [], nextSteps: [] },
        raw: { tokensIn: 1, tokensOut: 1 },
      } as never;
    },
  };
  assert.equal(
    await runCoreAgentSafely(hanging, 'backend-agent', 'Task', { timeoutMs: 20 }),
    null,
  );
});

test('guardrails accept executed agent test paths incl _shared', () => {
  for (const relativePath of ['agents/_shared/test/manifest.test.mjs','agents/backend-agent/test/agent.test.mjs','agents/ai-ml-engineer/test/manifestCache.test.mjs','agents/c-engineer/test/cli_security.test.mjs','apps/api/test/x.test.ts']) {
    assert.equal(checkPatchGuardrails([{relativePath,content:'import test from "node:test";'}]).ok,true,relativePath);
  }
  assert.equal(checkPatchGuardrails([{relativePath:'tests/root.test.mjs',content:'x'}]).ok,false);
  // Helper modules under test/ are not executed and stay rejected.
  assert.equal(checkPatchGuardrails([{relativePath:'agents/_shared/test/runLoadManifest.mjs',content:'x'}]).ok,false);
});
