import test from 'node:test';
import assert from 'node:assert';
import { sanitizeErrorMessage, sanitizeCliInput, runAgentCli } from '../cli.mjs';

test('sanitizeErrorMessage redacts process.env values and strips paths', () => {
  process.env.TEST_SECRET_TOKEN = 'SuperSecretToken123!';
  const messy = 'Error at /home/user/project/agents/foo/index.js:10:5 with token SuperSecretToken123!';
  const cleaned = sanitizeErrorMessage(messy);
  assert.strictEqual(cleaned.includes('SuperSecretToken123!'), false);
  assert.strictEqual(cleaned.includes('[REDACTED]'), true);
  assert.strictEqual(cleaned.includes('/home/user/project/agents/foo/index.js'), false);
  assert.strictEqual(cleaned.includes('index.js:10:5'), true);
});

sanitizeCliInput
test('sanitizeCliInput trims strings recursively', () => {
  const payload = { a: '  hello  ', b: { c: ' world ' } };
  sanitizeCliInput(payload);
  assert.strictEqual(payload.a, 'hello');
  assert.strictEqual(payload.b.c, 'world');
});
