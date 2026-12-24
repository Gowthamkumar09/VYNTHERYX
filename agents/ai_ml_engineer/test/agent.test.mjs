import { strict as assert } from 'assert';
import { parseCLIArgs } from '../agent.mjs';

/**
 * Test suite for strict CLI argument validation in the AI‑ML Engineer agent.
 */

// Helper to capture thrown errors.
function expectError(fn, expectedMessage) {
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    assert.ok(e.message.includes(expectedMessage), `Expected error message to include "${expectedMessage}", got "${e.message}"`);
  }
  assert.ok(threw, `Expected function to throw an error containing "${expectedMessage}"`);
}

// 1. Unrecognized flag should cause an error.
expectError(() => parseCLIArgs(['--unknown', 'value']), 'Unrecognized flag');

// 2. Missing required flag (--project) should cause an error.
expectError(() => parseCLIArgs([]), 'Missing required argument');

// 3. Flag provided without a value should cause an error.
expectError(() => parseCLIArgs(['--project']), 'Missing value for flag');

// 4. Valid arguments should be parsed correctly.
const result = parseCLIArgs(['--project', 'myProject', '--model', 'gpt-4']);
assert.deepEqual(result, { project: 'myProject', model: 'gpt-4' }, 'Parsed arguments do not match expected output');

// 5. Optional flag omitted should still succeed.
const resultOnlyProject = parseCLIArgs(['--project', 'onlyProject']);
assert.deepEqual(resultOnlyProject, { project: 'onlyProject' }, 'Parsed arguments with only required flag do not match expected output');

console.log('All CLI argument validation tests passed.');
