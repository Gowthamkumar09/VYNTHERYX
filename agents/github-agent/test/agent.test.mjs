import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidConventionalCommit } from '../src/agent.mjs';

test('validates conventional commit message format', () => {
  assert.equal(isValidConventionalCommit('fix(api): handle timeout (#12)'), true);
  assert.equal(isValidConventionalCommit('random update'), false);
});
