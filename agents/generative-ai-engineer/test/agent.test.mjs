import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPromptAndSchema } from '../src/agent.mjs';

test('validates structured LLM schema contracts and token estimation', () => {
  const bad = auditPromptAndSchema({ systemInstruction: 'Short', expectJson: true });
  assert.equal(bad.valid, false);
  const ok = auditPromptAndSchema({ systemInstruction: 'You are VYNTHERYX Architect producing strict JSON schemas.', expectJson: true, jsonSchema: { type: 'object' }, prompt: 'Analyze system' });
  assert.equal(ok.valid, true);
  assert.ok(ok.estimatedInputTokens > 5);
});
