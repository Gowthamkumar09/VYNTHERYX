import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditCppSource(code, file = 'main.cpp') {
  const warnings = [];
  if (/\.hp*$/.test(file) && /using\s+namespace\s+std\s*;/.test(code)) {
    warnings.push('Avoid "using namespace std;" in C++ header files.');
  }
  if (/\.hp*$/.test(file) && !/#pragma\s+once|#ifndef\s+/.test(code)) {
    warnings.push('Header missing #pragma once or include guard.');
  }
  if (/\bdelete\s+/.test(code) && !/unique_ptr|shared_ptr/.test(code)) {
    warnings.push('Prefer RAII containers or smart pointers over manual delete.');
  }
  return { clean: warnings.length === 0, warnings };
}

export async function runAgent(input = {}) {
  return { status: 'completed', audit: auditCppSource(input.code || '#include <iostream>\nint main() { return 0; }', input.file || 'main.cpp') };
}

/**
 * Malformed-prompt handling (previously an unwired gtest file that never
 * ran). Implemented here so agents/cpp-engineer/test/agent.test.mjs —
 * executed by agents/registry.mjs test — actually covers it.
 */
export function processPrompt(prompt) {
  if (typeof prompt !== 'string' || prompt.trim() === '') {
    return { error: 'empty prompt' };
  }
  let parsed;
  try {
    parsed = JSON.parse(prompt);
  } catch {
    return { error: 'prompt is not valid JSON' };
  }
  if (!parsed || typeof parsed.task !== 'string' || parsed.task.trim() === '') {
    return { error: 'missing required field: task' };
  }
  return { status: 'completed', task: parsed.task, audit: auditCppSource(parsed.code || '', parsed.file || 'main.cpp') };
}
