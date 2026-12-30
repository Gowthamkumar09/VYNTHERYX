import assert from 'node:assert/strict';
import test from 'node:test';
import { llmReasoningMaxCalls, selectLlmCohort } from '../src/engine/llm-reasoning.js';

test('local Ollama may reason about all 25 every sweep; cloud cap stays bounded', () => {
  assert.equal(llmReasoningMaxCalls({} as NodeJS.ProcessEnv), 3);
  assert.equal(
    llmReasoningMaxCalls({ VYNTHERYX_LLM_AGENT_MAX_CALLS: '99' } as NodeJS.ProcessEnv), 8,
    'metered provider: quota guard cannot be removed by config',
  );
  assert.equal(
    llmReasoningMaxCalls({ VYNTHERYX_LLM_LOCAL_OLLAMA: '1' } as NodeJS.ProcessEnv), 25,
    'explicit local provider: all 25 agents every sweep, no quota to protect',
  );
  assert.equal(
    llmReasoningMaxCalls({
      VYNTHERYX_LLM_LOCAL_OLLAMA: '1', VYNTHERYX_LLM_AGENT_MAX_CALLS: '10',
    } as NodeJS.ProcessEnv), 10,
    'operator can still choose a smaller local cohort',
  );
  assert.equal(selectLlmCohort(0, 25).length, 25);
});
