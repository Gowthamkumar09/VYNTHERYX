import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTextForSecrets } from '../src/agent.mjs';

test('detects hardcoded token patterns accurately', () => {
  assert.deepEqual(scanTextForSecrets('const clean = true;'), []);
  assert.deepEqual(scanTextForSecrets('const k = "' + 'ghp_' + '1234567890abcdefghijklmnop";'), ['github-pat']);
});
