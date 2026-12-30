import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { ALL_AGENT_SLUGS, buildAgentInputs, runAllAgents } from '../src/engine/all-agents.js';
import {
  applyVerdictGuardrails, LLM_COHORT_ORDER, llmReasoningMaxCalls,
  runLlmReasoning, selectLlmCohort,
} from '../src/engine/llm-reasoning.js';

const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..');
const SIX_HOURS = 6 * 60 * 60 * 1000;

test('LLM cohort covers all 25 agents over successive sweeps, weakest first', () => {
  assert.equal(LLM_COHORT_ORDER.length, 25);
  assert.deepEqual([...LLM_COHORT_ORDER].sort(), [...ALL_AGENT_SLUGS].sort());
  const first = selectLlmCohort(0, 3);
  assert.deepEqual(first, ['java-engineer', 'c-engineer', 'cpp-engineer']);
  const seen = new Set<string>();
  for (let bucket = 0; bucket < 9; bucket++) {
    const cohort = selectLlmCohort(bucket * SIX_HOURS, 3);
    assert.equal(new Set(cohort).size, cohort.length, 'no duplicates in a cohort');
    for (const slug of cohort) seen.add(slug);
  }
  assert.equal(seen.size, 25, 'every agent gets LLM judgement within 9 sweeps');
  assert.deepEqual(selectLlmCohort(0, 0), []);
  assert.equal(llmReasoningMaxCalls({} as NodeJS.ProcessEnv), 3);
  assert.equal(
    llmReasoningMaxCalls({ VYNTHERYX_LLM_AGENT_MAX_CALLS: '99' } as NodeJS.ProcessEnv), 8,
    'env cap is bounded, quota guard cannot be removed by config',
  );
});

test('verdict guardrails: idle never proceeds, failed never proceeds', () => {
  const base = {
    slug: 'java-engineer' as const, tokensIn: 1, tokensOut: 1, error: null,
    verdict: {
      summary: 'Looks great.', verdict: 'proceed' as const, confidence: 0.95,
      risks: [], nextSteps: [],
    },
  };
  const idle = applyVerdictGuardrails(base, 'idle');
  assert.equal(idle.verdict?.verdict, 'insufficient-evidence');
  assert.ok((idle.verdict?.confidence ?? 1) <= 0.3);
  const failed = applyVerdictGuardrails(base, 'failed');
  assert.equal(failed.verdict?.verdict, 'revise');
  const real = applyVerdictGuardrails(base, 'real');
  assert.equal(real.verdict?.verdict, 'proceed');
  const none = applyVerdictGuardrails({ ...base, verdict: null, error: '429' }, 'idle');
  assert.equal(none.verdict, null, 'no provider answer stays null, never invented');
});

test('LLM reasoning now works for agents beyond the original three', async () => {
  const gateway = {
    generateJson: async (req: { systemInstruction: string }) => {
      assert.match(req.systemInstruction, /devops-agent/);
      assert.match(req.systemInstruction, /duplicate crons/);
      return {
        data: {
          summary: 'Two workflows share a cron.', verdict: 'revise', confidence: 0.8,
          risks: ['quota contention'], nextSteps: ['stagger schedules'],
        },
        raw: { tokensIn: 10, tokensOut: 5 },
      };
    },
  };
  const res = await runLlmReasoning(gateway as never, 'devops-agent', '{"sharedCrons":1}', 'ctx');
  assert.equal(res.verdict?.verdict, 'revise');
});

test('sweep feeds real breadth: all workflows, many JS/Py files, docs corpus', () => {
  const inputs = buildAgentInputs(rootDir, {
    commitMessages: ['feat: a', 'fix: b', 'docs: c'],
  });
  const workflows = inputs['devops-agent'].input.workflows as unknown[];
  assert.ok(workflows.length >= 3, `all workflow files fed, got ${workflows.length}`);
  assert.match(inputs['devops-agent'].inputSource, /cross-audited/);
  const jsFiles = inputs['javascript-engineer'].input.files as string[];
  assert.ok(jsFiles.length >= 20, `every agent source scanned, got ${jsFiles.length}`);
  const pyFiles = inputs['python-engineer'].input.files as string[];
  assert.ok(pyFiles.length >= 10, `many real .py files, got ${pyFiles.length}`);
  assert.deepEqual(
    inputs['github-agent'].input.commitMessages, ['feat: a', 'fix: b', 'docs: c'],
  );
  assert.match(String(inputs['research-agent'].input.corpus), /ARCHITECTURE|ADVANCED_FEATURES/);
  assert.match(inputs['java-engineer'].inputSource, /empty scan|file\(s\)/);
});

test('rotating cohort sweep enriches weakest agents and guardrails idle java', async () => {
  const gateway = {
    generateJson: async () => ({
      data: {
        summary: 'Proceed anyway.', verdict: 'proceed', confidence: 0.9,
        risks: [], nextSteps: [],
      },
      raw: { tokensIn: 1, tokensOut: 1 },
    }),
  };
  const results = await runAllAgents(rootDir, {
    candidateTitle: 'test', gateway: gateway as never, llmNowMs: 0, llmMaxCalls: 3,
  });
  assert.equal(results.length, 25);
  const java = results.find((r) => r.slug === 'java-engineer');
  // No Java in repo => idle evidence => LLM "proceed" must be downgraded.
  assert.match(java?.summary ?? '', /LLM reasoning: verdict=insufficient-evidence/);
  const cpp = results.find((r) => r.slug === 'cpp-engineer');
  assert.match(cpp?.summary ?? '', /LLM reasoning: verdict=/);
  const security = results.find((r) => r.slug === 'security-agent');
  assert.doesNotMatch(security?.summary ?? '', /LLM reasoning/,
    'cap honoured: only the cohort gets LLM calls this sweep');
});
