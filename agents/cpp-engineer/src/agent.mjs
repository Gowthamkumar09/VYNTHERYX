import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { stripCLike, extractFunctions } from '../../_shared/c-like.mjs';
import { autofixCppSource, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const CPP_RULES = [
  { rule: 'unsafe-c-string', severity: 'high', re: /\b(strcpy|strcat|sprintf|gets)\s*\(/, message: 'Unbounded C string function in C++; use std::string / std::snprintf.' },
  { rule: 'c-style-cast', severity: 'low', re: /\(\s*(?:int|char|float|double|long|void\s*\*)\s*\)\s*[A-Za-z_(]/, message: 'C-style cast bypasses type checks; use static_cast/reinterpret_cast explicitly.' },
  { rule: 'bits-header', severity: 'low', re: /#include\s*<bits\/stdc\+\+\.h>/, message: '#include <bits/stdc++.h> is non-portable and slows builds; include what you use.' },
  { rule: 'manual-lock-unlock', severity: 'medium', re: /\.lock\s*\(\s*\)/, message: 'Manual lock() without RAII: an exception/early return deadlocks; use std::lock_guard/std::unique_lock.', wholeFileAbsent: /lock_guard|unique_lock|scoped_lock/ },
  { rule: 'system-call', severity: 'medium', re: /\bsystem\s*\(/, message: 'system() runs a shell command; prefer direct library/process APIs.' },
  { rule: 'catch-all', severity: 'medium', re: /catch\s*\(\s*\.\.\.\s*\)/, message: 'catch(...) swallows every failure type with no diagnostics; catch std::exception and log what().' },
  { rule: 'stoi-unguarded', severity: 'medium', re: /std::stoi\s*\(/, message: 'std::stoi throws on malformed input; guard with try/catch or use std::from_chars.', wholeFileAbsent: /\btry\s*\{/ },
  { rule: 'pass-by-value', severity: 'low', re: /\(\s*(?:std::string|std::vector<[^>]+>)\s+\w+\s*[,)]/, message: 'Large object passed by value copies it; take const T& unless you need ownership.' },
  { rule: 'virtual-without-override', severity: 'medium', re: /\bvirtual\s+[\w:<>&*\s]+\w+\s*\([^)]*\)\s*;/, message: 'virtual function in a derived class without override; a signature typo silently creates a new function instead of overriding.', wholeFileAbsent: /\boverride\b/ },
  { rule: 'thread-detach', severity: 'high', re: /\.detach\s*\(\s*\)/, message: 'detach()ed thread can outlive the objects it captures (use-after-free) and errors vanish; join or use std::jthread.' },
  { rule: 'reinterpret-cast', severity: 'medium', re: /\breinterpret_cast\s*</, message: 'reinterpret_cast bypasses the type system (aliasing/alignment UB); justify it or use memcpy/static_cast.' },
  { rule: 'using-namespace-std', severity: 'low', re: /using\s+namespace\s+std\s*;/, message: 'using namespace std; pollutes the namespace and causes ambiguous overloads; qualify std:: names.' },
  { rule: 'endl-flush', severity: 'low', re: /std::endl/, message: 'std::endl flushes on every line (slow in loops); use newline and flush only when needed.' },
];

/**
 * Static C++ audit with structured details (rule/severity/line) alongside
 * the original warning strings. Empty input is honest idle, not "clean".
 */
export function auditCppSource(code, file = 'main.cpp') {
  const src = String(code ?? '');
  if (!src.trim()) {
    return { clean: true, idle: true, note: 'No C++ code supplied; nothing audited.', warnings: [], details: [] };
  }
  const stripped = stripCLike(src);
  const details = [];
  const add = (rule, severity, line, message) => details.push({ rule, severity, line, message, via: 'structural' });
  const isHeader = /\.hp*$/.test(file) || /\.hxx$/.test(file);
  if (isHeader && /using\s+namespace\s+std\s*;/.test(stripped)) {
    add('using-namespace-header', 'medium', 1, 'Avoid "using namespace std;" in C++ header files.');
  }
  if (isHeader && !/#pragma\s+once|#ifndef\s+/.test(src)) {
    add('missing-include-guard', 'medium', 1, 'Header missing #pragma once or include guard.');
  }
  if (/\bdelete\s+/.test(stripped) && !/unique_ptr|shared_ptr/.test(stripped)) {
    add('manual-delete', 'low', 1, 'Prefer RAII containers or smart pointers over manual delete.');
  }

  const lines = stripped.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of CPP_RULES) { if (r.wholeFileAbsent && r.wholeFileAbsent.test(stripped)) continue; if (r.re.test(line)) add(r.rule, r.severity, i + 1, r.message); }
  });

  // Raw owning allocation: `new` with no matching delete and no smart
  // pointer taking ownership — a leak (or double-free waiting to happen).
  const newCount = (stripped.match(/\bnew\s+(?:[A-Za-z_]\w*(?:::\w+)*\s*(?:\(|\[)|[A-Za-z_]\w*\s*;)/g) || []).length
    + (stripped.match(/=\s*new\s+/g) || []).length;
  const deleteCount = (stripped.match(/\bdelete\s*(\[\s*\])?\s*[A-Za-z_(]/g) || []).length;
  const smartPtr = /unique_ptr|shared_ptr|make_unique|make_shared/.test(stripped);
  if (newCount > 0 && deleteCount === 0 && !smartPtr) {
    const firstNew = lines.findIndex((l) => /\bnew\s+/.test(l));
    add('new-without-delete', 'high', firstNew + 1,
      `${newCount} raw new allocation(s) with no delete and no smart pointer; ownership is unmanaged (leak risk).`);
  } else if (newCount > deleteCount && !smartPtr) {
    add('new-delete-imbalance', 'medium', 1,
      `${newCount} new allocation(s) vs ${deleteCount} delete(s); check every allocation has exactly one owner/delete.`);
  }
  for (const m of stripped.matchAll(/\b([A-Za-z_]\w*(?:::\w+)*)\s*\*\s*(\w+)\s*=\s*new\s+/g)) {
    if (!smartPtr) {
      add('raw-owning-pointer', 'medium', stripped.slice(0, m.index).split(/\r?\n/).length,
        `Raw owning pointer "${m[2]}" (${m[1]}*); prefer std::unique_ptr<${m[1]}>.`);
    }
  }
  // new[] must pair with delete[]; scalar new with delete. Mixing them is
  // undefined behaviour even when the counts balance.
  const arrayNews = (stripped.match(/=\s*new\s+[A-Za-z_][\w:<>]*\s*\[/g) || []).length;
  const arrayDeletes = (stripped.match(/\bdelete\s*\[\s*\]/g) || []).length;
  const scalarDeletes = (stripped.match(/\bdelete\s+(?!\[\s*\])[A-Za-z_(]/g) || []).length;
  if (arrayNews > 0 && arrayDeletes < arrayNews && scalarDeletes > 0) {
    add('array-delete-mismatch', 'high', 1,
      `${arrayNews} array new[] allocation(s) but delete used without [] — array allocations require delete[] (undefined behaviour otherwise).`);
  }
  if (/\bvirtual\b/.test(stripped) && /\bclass\s+\w+/.test(stripped) && !/virtual\s+~/.test(stripped)) {
    add('missing-virtual-destructor', 'medium', 1,
      'Polymorphic class (has virtual functions) without a virtual destructor; deleting via a base pointer is undefined behaviour.');
  }
  // Per-function ownership: a delete in another function does not balance
  // a raw new here (whole-file counts used to mask exactly that).
  if (!smartPtr) {
    for (const fn of extractFunctions(stripped)) {
      const news = (fn.body.match(/=\s*new\s+/g) || []).length;
      const deletes = (fn.body.match(/\bdelete\s*(\[\s*\])?\s*[A-Za-z_(]/g) || []).length;
      const returnsPtr = /return\s+[A-Za-z_(]/.test(fn.body) && fn.name !== 'main';
      if (news > deletes && !returnsPtr && !details.some((d) => d.rule === 'new-without-delete')) {
        add('new-delete-imbalance', 'medium', fn.line,
          `${fn.name}(): ${news} raw new allocation(s) vs ${deletes} delete(s) in the same function; check ownership.`);
      }
    }
  }
  if (/for\s*\([\s\S]*?\)\s*\{[^}]*\.erase\s*\(\s*\w+\s*\)/.test(stripped) && !/it\s*=\s*\w+\.erase\s*\(/.test(stripped)) {
    add('iterator-invalidation', 'high', 1, 'erase(it) inside a loop without using the returned iterator (it = c.erase(it)) invalidates it; incrementing/using it afterwards is undefined behaviour.');
  }
  // Dangling reference (round 8): function declared to return T& whose body
  // returns a local variable by name — the reference outlives the local.
  for (const m of stripped.matchAll(/\b[\w:<>]+\s*&\s*(\w+)\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)) {
    const locals = new Set([...m[2].matchAll(/(?:^|[;{\n])\s*(?:std::)?[\w:<>]+\s+(\w+)\s*(?:=|;|\()/g)].map((x) => x[1]));
    const ret = m[2].match(/\breturn\s+(\w+)\s*;/);
    if (ret && locals.has(ret[1]) && !/\bstatic\b/.test(m[2])) {
      add('return-local-reference', 'critical', stripped.slice(0, m.index).split(/\r?\n/).length,
        `${m[1]}() returns a reference to local "${ret[1]}"; it dangles after return — return by value or make it static with intent.`);
    }
  }
  // Use-after-move: x used after std::move(x) with no reassignment between.
  const moved = new Set();
  for (const stmt of stripped.split(';')) {
    const mv = stmt.match(/std::move\s*\(\s*(\w+)\s*\)/);
    const assign = stmt.match(/(?:^|[\s{(,])(\w+)\s*=(?!=)/);
    if (assign && moved.has(assign[1]) && !mv) moved.delete(assign[1]);
    if (mv) { moved.add(mv[1]); continue; }
    for (const name of moved) {
      if (new RegExp(`\\b${name}\\s*(?:\\.|->|\\[)`).test(stmt)) {
        add('use-after-move', 'high', 1,
          `"${name}" is used after std::move(${name}) with no reassignment; its state is unspecified — reassign before use.`);
        moved.delete(name);
      }
    }
  }
  details.sort((a, b) => a.line - b.line);
  const warnings = details.map((d) => d.message);
  return { clean: warnings.length === 0, idle: false, warnings, details, functions: extractFunctions(stripped).map((f) => f.name), analysis: 'structural-tokenizer' };
}

export async function runAgent(input = {}) {
  const audit = auditCppSource(input.code || '', input.file || 'main.cpp');
  const result = { status: audit.idle ? 'idle' : 'completed', audit };
  if (input.fix && input.code) {
    const fix = autofixCppSource(input.code, input.file || 'main.cpp');
    result.fix = { ...fix, verification: verifyFix(audit.details, auditCppSource(fix.fixedSource, input.file || 'main.cpp').details, fix.applied) };
  }
  return result;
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
