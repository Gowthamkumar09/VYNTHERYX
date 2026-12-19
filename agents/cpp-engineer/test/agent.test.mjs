import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCppSource } from '../src/agent.mjs';

test('audits C++ headers for include guards and namespace hygiene', () => {
  const bad = auditCppSource('using namespace std; class A {};', 'engine.hpp');
  assert.equal(bad.clean, false);
  assert.equal(bad.warnings.length, 2);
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
