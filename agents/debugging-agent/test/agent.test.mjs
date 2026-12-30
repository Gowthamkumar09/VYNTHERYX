import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { diagnoseStackTrace, parseStackTrace, runAgent } from '../src/agent.mjs';

test('parses stack frames and verifies valid syntax', async () => {
  const frames = parseStackTrace('Error: boom\n    at main (/app/server.mjs:42:9)');
  assert.equal(frames[0].line, 42);
  // Resolve relative to this test file, not the caller's cwd, so the test
  // passes both from the repo root and from agents/debugging-agent.
  const agentFile = fileURLToPath(new URL('../src/agent.mjs', import.meta.url));
  const res = await runAgent({ file: agentFile });
  assert.equal(res.syntaxOk, true);
});

test('diagnoseStackTrace: error type, top app frame, TypeError cause', () => {
  const d = diagnoseStackTrace([
    "TypeError: Cannot read properties of undefined (reading 'id')",
    '    at handler (/app/src/routes.mjs:17:11)',
    '    at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)',
    '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
  ].join('\n'));
  assert.equal(d.errorType, 'TypeError');
  assert.match(d.message, /Cannot read properties/);
  assert.equal(d.likelyCause, 'TypeError');
  assert.equal(d.frameCount, 3);
  assert.equal(d.frameless, false);
  assert.deepEqual(d.topAppFrame, {
    file: '/app/src/routes.mjs', line: 17, column: 11, functionName: 'handler',
  });
});

test('top app frame skips node_modules/internal frames above it', () => {
  const d = diagnoseStackTrace([
    'ReferenceError: config is not defined',
    '    at Object.<anonymous> (/app/node_modules/pkg/index.js:3:1)',
    '    at Module._compile (node:internal/modules/cjs/loader:1521:14)',
    '    at boot (/app/src/boot.mjs:8:3)',
  ].join('\n'));
  assert.equal(d.likelyCause, 'ReferenceError');
  assert.equal(d.topAppFrame.file, '/app/src/boot.mjs');
});

test('classifies SyntaxError, ENOENT, network, rate-limit and timeout', () => {
  const cases = [
    ['SyntaxError: Unexpected token }', 'SyntaxError'],
    ["Error: ENOENT: no such file or directory, open '/app/missing.json'", 'ENOENT'],
    ['TypeError: fetch failed\n    at main (/app/src/main.mjs:5:9)', 'network'],
    ['Error: connect ECONNREFUSED 127.0.0.1:5432', 'network'],
    ['Error: Request failed with status code 429 Too Many Requests', 'rate-limit'],
    ['Error: Groq rate limit exceeded, retry later', 'rate-limit'],
    ['Error: ETIMEDOUT: connection timed out', 'timeout'],
    ['Error: something entirely else', 'unknown'],
  ];
  for (const [trace, expected] of cases) {
    assert.equal(diagnoseStackTrace(trace).likelyCause, expected, trace);
  }
});

test('frameless traces are counted honestly, with no invented frame', () => {
  const d = diagnoseStackTrace('Error: boom with no stack at all');
  assert.equal(d.frameless, true);
  assert.equal(d.frameCount, 0);
  assert.equal(d.topAppFrame, null);
  assert.deepEqual(d.frames, []);
});

test('runAgent accepts a failureTraces array and summarises it', async () => {
  const res = await runAgent({
    failureTraces: [
      'TypeError: x is not a function\n    at run (/app/src/run.mjs:12:4)',
      'Error: ENOENT: no such file or directory, open \'/app/nope\'',
      'plain failure text, no frames, no error type',
    ],
  });
  assert.equal(res.status, 'completed');
  assert.equal(res.diagnoses.length, 3);
  assert.equal(res.diagnosis.likelyCause, 'TypeError');
  assert.equal(res.frames.length, 1);
  assert.deepEqual(res.summary, {
    traceCount: 3,
    framelessCount: 2,
    byLikelyCause: { TypeError: 1, ENOENT: 1, unknown: 1 },
  });
});

test('runAgent still accepts a lone stackTrace string (legacy shape)', async () => {
  const res = await runAgent({
    stackTrace: 'Error: boom\n    at main (/app/server.mjs:42:9)',
  });
  assert.equal(res.status, 'completed');
  assert.equal(res.frames[0].line, 42);
  assert.equal(res.summary.traceCount, 1);
});

test('empty input diagnoses nothing and invents nothing', async () => {
  const res = await runAgent({});
  assert.deepEqual(res.frames, []);
  assert.deepEqual(res.diagnoses, []);
  assert.equal(res.diagnosis, null);
  assert.deepEqual(res.summary, { traceCount: 0, framelessCount: 0, byLikelyCause: {} });
});
