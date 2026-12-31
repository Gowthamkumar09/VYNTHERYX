// Issues #54/#56: JSON logs carry one correlationId per run, propagated
// loader -> CLI -> validation; --trace-id honoured; UUID auto-generated.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, getCorrelationId, parseTraceIdFlag, withCorrelationId } from '../logger.mjs';
import { loadValidatedManifest } from '../loader.mjs';

const SHARED_DIR = path.dirname(fileURLToPath(import.meta.url));
const AGENT_DIR = path.join(SHARED_DIR, '..', '..', 'testing-agent');

function captureStderr(fn) {
  const lines = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk) => { lines.push(String(chunk)); return true; };
  try { fn(); } finally { process.stderr.write = original; }
  return lines.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('two separate modules (loader + validation) share the same correlationId', () => {
  const entries = captureStderr(() => {
    withCorrelationId('test-correlation-1', () => {
      loadValidatedManifest(AGENT_DIR);
    });
  });
  const modules = new Set(entries.map((e) => e.module));
  assert.ok(modules.has('loader'), `loader logged: ${JSON.stringify(entries)}`);
  assert.ok(modules.has('validation'), `validation logged: ${JSON.stringify(entries)}`);
  for (const entry of entries) {
    assert.strictEqual(entry.correlationId, 'test-correlation-1');
    assert.ok(entry.ts && entry.level && entry.msg, 'JSON log shape');
  }
});

test('omitted correlationId auto-generates a UUID for the run', () => {
  let seen = null;
  const lines = [];
  withCorrelationId(null, () => {
    seen = getCorrelationId();
    createLogger('cli', { sink: (l) => lines.push(JSON.parse(l)) }).info('cli.start');
  });
  assert.match(seen, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.strictEqual(lines[0].correlationId, seen);
});

test('parseTraceIdFlag honours both forms and rejects a missing value', () => {
  assert.deepStrictEqual(parseTraceIdFlag(['--trace-id', 'abc', '{}']), { traceId: 'abc', rest: ['{}'] });
  assert.deepStrictEqual(parseTraceIdFlag(['{}', '--trace-id=xyz']), { traceId: 'xyz', rest: ['{}'] });
  assert.deepStrictEqual(parseTraceIdFlag(['{}']), { traceId: null, rest: ['{}'] });
  assert.throws(() => parseTraceIdFlag(['--trace-id']), /requires a value/);
});

test('CLI stderr lines are JSON carrying the --trace-id value', async () => {
  const { spawn } = await import('node:child_process');
  const script = `
    import { runAgentCli } from ${JSON.stringify(path.join(SHARED_DIR, '..', 'cli.mjs'))};
    import { loadValidatedManifest } from ${JSON.stringify(path.join(SHARED_DIR, '..', 'loader.mjs'))};
    await runAgentCli(async () => {
      loadValidatedManifest(${JSON.stringify(AGENT_DIR)});
      return { status: 'completed' };
    });
  `;
  const { stdout, stderr, code } = await new Promise((resolve) => {
    // 'cli.mjs' stands in for the script path so argv matches a real CLI file.
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, 'cli.mjs', '--trace-id=trace-e2e-43', '{}']);
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (c) => resolve({ stdout: out, stderr: err, code: c }));
  });
  assert.strictEqual(code, 0, stderr);
  assert.strictEqual(JSON.parse(stdout).status, 'completed');
  const entries = stderr.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const modules = new Set(entries.map((e) => e.module));
  for (const m of ['cli', 'loader', 'validation']) assert.ok(modules.has(m), `${m} logged`);
  for (const entry of entries) assert.strictEqual(entry.correlationId, 'trace-e2e-43');
});
