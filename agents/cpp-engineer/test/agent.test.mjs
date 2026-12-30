import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCppSource } from '../src/agent.mjs';

test('audits C++ headers for include guards and namespace hygiene', () => {
  const bad = auditCppSource('using namespace std; class A {};', 'engine.hpp');
  assert.equal(bad.clean, false);
  assert.equal(bad.warnings.length, 3);
  const good = auditCppSource('#pragma once\n#include <memory>\nclass Engine {};', 'engine.hpp');
  assert.equal(good.clean, true);
});

import { processPrompt } from '../src/agent.mjs';

test('malformed prompts return an error instead of throwing', () => {
  assert.ok(processPrompt('').error);
  assert.ok(processPrompt('Just some random text, not JSON').error);
  assert.ok(processPrompt('{ "description": "Test without task field" }').error);
  assert.equal(processPrompt('{"task":"audit"}').status, 'completed');
});

import { runAgent } from '../src/agent.mjs';

test('raw new without delete, unsafe C strings, missing virtual destructor', () => {
  const code = [
    '#include <cstring>',
    'class Shape { public: virtual double area(); };',
    'int main() {',
    '  Shape* s = new Shape();',
    '  char buf[8]; strcpy(buf, name);',
    '  return 0;',
    '}',
  ].join('\n');
  const audit = auditCppSource(code, 'main.cpp');
  const rules = audit.details.map((d) => d.rule);
  assert.ok(rules.includes('new-without-delete'));
  assert.ok(rules.includes('raw-owning-pointer'));
  assert.ok(rules.includes('unsafe-c-string'));
  assert.ok(rules.includes('missing-virtual-destructor'));
  assert.equal(audit.details.find((d) => d.rule === 'unsafe-c-string').line, 5);

  const modern = auditCppSource(
    '#include <memory>\nclass Engine {};\nauto p = std::make_unique<Engine>();\n', 'main.cpp',
  );
  assert.equal(modern.clean, true);
});

test('empty C++ input is honest idle, not clean-by-default', async () => {
  assert.equal(auditCppSource('').idle, true);
  assert.equal((await runAgent({ code: '' })).status, 'idle');
  assert.equal((await runAgent({ code: 'int main() { return 0; }' })).status, 'completed');
});

test('structural: strcpy in comment is not a warning; per-function new/delete', () => {
  const commented = auditCppSource('int main() { /* strcpy(a, b); */ return 0; }', 'main.cpp');
  assert.equal(commented.clean, true);
  const leak = auditCppSource([
    'struct Engine {};',
    'void cleanup(Engine* e) { delete e; }',
    'int main() { Engine* e = new Engine(); return 0; }',
  ].join('\n'), 'main.cpp');
  assert.ok(leak.details.some((d) => d.rule === 'new-delete-imbalance' || d.rule === 'new-without-delete'));
});
