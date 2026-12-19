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
