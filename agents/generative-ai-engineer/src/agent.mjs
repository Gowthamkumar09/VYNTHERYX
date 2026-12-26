import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditPromptAndSchema(spec = {}) {
  const issues = [];
  if (!spec.systemInstruction || spec.systemInstruction.length < 20) issues.push('System instruction is too brief for reliable role grounding.');
  if (spec.expectJson && (!spec.jsonSchema || spec.jsonSchema.type !== 'object')) issues.push('Structured JSON calls must supply an object jsonSchema.');
  const estimatedTokens = Math.ceil((String(spec.systemInstruction || '').length + String(spec.prompt || '').length) / 4);
  return { valid: issues.length === 0, issues, estimatedInputTokens: estimatedTokens };
}

export async function runAgent(input = {}) {
  return { status: 'completed', audit: auditPromptAndSchema(input) };
}
