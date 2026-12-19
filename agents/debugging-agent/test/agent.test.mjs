import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStackTrace, runAgent } from '../src/agent.mjs';

test('parses stack frames and verifies valid syntax', async () => {
  const frames = parseStackTrace('Error: boom\n    at main (/app/server.mjs:42:9)');
  assert.equal(frames[0].line, 42);
  const res = await runAgent({ file: './src/agent.mjs' });
  assert.equal(res.syntaxOk, true);
});
