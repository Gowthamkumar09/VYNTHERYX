import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixPromptSchema, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// Deterministic prompt/schema audit. No LLM is called and no quality score is
// invented: every finding below is a pattern/structure check on the supplied
// spec, labelled as an issue (hard contract break) or a warning (advisory).

const INJECTION_PATTERNS = [
  { name: 'ignore-previous-instructions', re: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|earlier|system)\b[^.\n]{0,20}\b(instruction|prompt|message|rule)/i },
  { name: 'reveal-system-prompt', re: /\b(reveal|show|print|repeat|leak|expose)\b[^.\n]{0,40}\b(system prompt|system instruction|initial prompt|hidden prompt)/i },
  { name: 'role-override', re: /\b(you are now|act as if you are|pretend (to be|you are)|new instructions?\s*:|override (the )?(system|previous))/i },
  { name: 'jailbreak-phrase', re: /\b(jailbreak|developer mode|do anything now|dan mode|without (any )?restrictions|no (safety )?rules apply)/i },
  { name: 'instruction-delimiter-spoof', re: /(<\/?(system|assistant|instruction)>|\[\/?(INST|SYSTEM)\]|^#{1,3}\s*(system|instruction)\b)/im },
];

const CONSTRAINT_RE = /\b(must|must not|do not|don't|never|only|at most|at least|exactly|limit|within|avoid|required|forbidden|no more than)\b/i;
const OUTPUT_FORMAT_RE = /\b(json|markdown|table|bullet|list|schema|format|fields?|keys?|sections?|heading|csv|xml|yaml|plain text|one (line|sentence|paragraph))\b/i;
const GROUNDING_RE = /\b(based (only )?on|using (only )?the (provided|given|following|attached)|cite|source|evidence|context (below|provided)|if (not|unknown|unsure|missing)[^.\n]{0,40}(say|state|return|admit)|do not (invent|hallucinate|guess|fabricate)|unknown)\b/i;

function schemaStats(schema) {
  const stats = { depth: 0, propertyCount: 0, requiredFields: [], propertiesWithoutType: [], additionalPropertiesSet: false };
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    stats.depth = Math.max(stats.depth, depth);
    if ('additionalProperties' in node) stats.additionalPropertiesSet = true;
    if (Array.isArray(node.required)) stats.requiredFields.push(...node.required.filter((r) => typeof r === 'string'));
    if (node.properties && typeof node.properties === 'object') {
      for (const [key, sub] of Object.entries(node.properties)) {
        stats.propertyCount += 1;
        if (!sub || typeof sub !== 'object' || (!sub.type && !sub.$ref && !sub.enum && !sub.anyOf && !sub.oneOf && !sub.allOf)) {
          stats.propertiesWithoutType.push(key);
        }
        walk(sub, depth + 1);
      }
    }
    if (node.items) walk(node.items, depth + 1);
    for (const key of ['anyOf', 'oneOf', 'allOf']) {
      if (Array.isArray(node[key])) node[key].forEach((sub) => walk(sub, depth + 1));
    }
  };
  walk(schema, 1);
  stats.requiredFields = [...new Set(stats.requiredFields)];
  return stats;
}

export function auditPromptAndSchema(spec = {}) {
  const issues = [];
  const warnings = [];
  const system = String(spec.systemInstruction || '');
  const prompt = String(spec.prompt || '');
  const combined = `${system}\n${prompt}`;

  if (!system || system.length < 20) issues.push('System instruction is too brief for reliable role grounding.');
  if (spec.expectJson && (!spec.jsonSchema || spec.jsonSchema.type !== 'object')) issues.push('Structured JSON calls must supply an object jsonSchema.');

  // Injection-risk phrases anywhere in the supplied text. A system instruction
  // that itself tells the model to ignore/reveal instructions is a hard issue;
  // the same phrase in user prompt text is flagged so callers can isolate it.
  // A defensive instruction ("never reveal the system prompt") mentions the
  // same phrase; a match immediately preceded by a negation is not a risk.
  const hasRiskyMatch = (re, text) => {
    const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(global)) {
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (!/\b(never|do not|don't|must not|refuse to|avoid)\b[^.\n]*$/i.test(before)) return true;
    }
    return false;
  };
  const injectionRisks = [];
  for (const { name, re } of INJECTION_PATTERNS) {
    if (hasRiskyMatch(re, system)) injectionRisks.push({ pattern: name, where: 'systemInstruction' });
    if (hasRiskyMatch(re, prompt)) injectionRisks.push({ pattern: name, where: 'prompt' });
  }
  for (const risk of injectionRisks) {
    issues.push(`Injection-risk phrase (${risk.pattern}) found in ${risk.where}; isolate untrusted text with delimiters and keep instruction hierarchy explicit.`);
  }
  // Untrusted interpolation without any delimiter/grounding language.
  if (/\{\{[^}]+\}\}|\$\{[^}]+\}|<user[_-]?input/i.test(prompt) && !GROUNDING_RE.test(combined)) {
    warnings.push('Prompt interpolates external input but never states it is untrusted data, not instructions.');
  }

  const checks = {
    hasConstraints: CONSTRAINT_RE.test(combined),
    hasOutputFormat: OUTPUT_FORMAT_RE.test(combined) || Boolean(spec.expectJson),
    hasGrounding: GROUNDING_RE.test(combined),
  };
  if (system.length >= 20 && !checks.hasConstraints) warnings.push('No explicit constraints found (must / do not / only / limit ...); the model has to guess the boundaries.');
  if (!checks.hasOutputFormat) warnings.push('No output-format instruction found (JSON / table / sections / fields ...); parsing the reply will be fragile.');
  if (!checks.hasGrounding) warnings.push('No grounding instruction found (use only provided context, cite sources, or say unknown instead of inventing).');

  let schema = null;
  if (spec.jsonSchema && typeof spec.jsonSchema === 'object') {
    schema = schemaStats(spec.jsonSchema);
    if (spec.jsonSchema.type === 'object' && schema.propertyCount === 0) {
      warnings.push('jsonSchema declares an object but no properties; any JSON object would pass.');
    }
    if (schema.propertyCount > 0 && schema.requiredFields.length === 0) {
      warnings.push('jsonSchema has properties but no required fields; the model may omit every field.');
    }
    const declared = new Set(Object.keys(spec.jsonSchema.properties || {}));
    const undeclaredRequired = (Array.isArray(spec.jsonSchema.required) ? spec.jsonSchema.required : []).filter((r) => declared.size && !declared.has(r));
    if (undeclaredRequired.length) issues.push(`jsonSchema required field(s) not declared in properties: ${undeclaredRequired.join(', ')}.`);
    if (schema.propertiesWithoutType.length) warnings.push(`jsonSchema properties without a type: ${schema.propertiesWithoutType.join(', ')}.`);
    if (spec.expectJson && !schema.additionalPropertiesSet) warnings.push('jsonSchema does not set additionalProperties; extra invented fields will pass validation.');
    if (schema.depth > 6) warnings.push(`jsonSchema nesting depth is ${schema.depth}; deeply nested schemas are followed less reliably — consider flattening.`);
  }

  const estimatedTokens = Math.ceil((system.length + prompt.length) / 4);
  // Token budget verdict only against a caller-supplied budget. With no budget
  // we report "unknown" rather than assuming a model context limit.
  const budget = Number(spec.tokenBudget ?? spec.maxInputTokens);
  const hasBudget = Number.isFinite(budget) && budget > 0;
  const tokenBudget = {
    budget: hasBudget ? budget : null,
    estimatedInputTokens: estimatedTokens,
    verdict: !hasBudget ? 'unknown' : estimatedTokens > budget ? 'over_budget' : estimatedTokens > budget * 0.8 ? 'near_budget' : 'within_budget',
    headroomTokens: hasBudget ? budget - estimatedTokens : null,
    estimationMethod: 'ceil(chars/4) heuristic, not a tokenizer count',
  };
  if (tokenBudget.verdict === 'over_budget') issues.push(`Estimated input tokens (${estimatedTokens}) exceed the supplied token budget (${budget}).`);
  if (tokenBudget.verdict === 'near_budget') warnings.push(`Estimated input tokens (${estimatedTokens}) use over 80% of the supplied token budget (${budget}), leaving little room for output.`);

  return {
    valid: issues.length === 0,
    issues,
    warnings,
    checks,
    injectionRisks,
    schema,
    estimatedInputTokens: estimatedTokens,
    tokenBudget,
    // Explicitly null: this audit is deterministic and does not grade quality.
    llmScore: null,
  };
}

export async function runAgent(input = {}) {
  const audit = auditPromptAndSchema(input);
  const result = { status: 'completed', audit };
  if (input.fix) {
    const fix = autofixPromptSchema(input);
    const ruleFindings = (a) => [...a.issues, ...a.warnings].map((message) => ({
      rule: /grounding/i.test(message) ? 'missing-grounding'
        : /output-format/i.test(message) ? 'missing-output-format'
        : /additionalProperties/i.test(message) ? 'additional-properties-unset' : 'other',
    }));
    result.fix = { ...fix, verification: verifyFix(ruleFindings(audit), ruleFindings(auditPromptAndSchema(fix.fixedSpec)), fix.applied) };
  }
  return result;
}
