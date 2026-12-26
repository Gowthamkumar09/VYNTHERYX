import test from 'node:test';
import assert from 'node:assert';
import { runAgentCli, sanitizeCliInput } from '../cli.mjs';

test('sanitizeCliInput trims strings correctly', () => {
  const payload = { name: '  test-agent  ', nested: { text: '  hello  ' }, num: 42 };
  sanitizeCliInput(payload);
  assert.strictEqual(payload.name, 'test-agent');
  assert.strictEqual(payload.nested.text, 'hello');
  assert.strictEqual(payload.num, 42);
});

test('runAgentCli handles unknown flags with exit code 1', async () => {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  const originalStdoutWrite = process.stdout.write;

  let stdoutOutput = '';
  process.stdout.write = (chunk) => {
    stdoutOutput += chunk;
  };

  process.argv = ['node', 'script.js', '--unknown-flag'];
  process.exitCode = 0;

  const dummyAgent = async (input) => ({ status: 'success', input });
  await runAgentCli(dummyAgent);

  process.argv = originalArgv;
  process.stdout.write = originalStdoutWrite;

  assert.strictEqual(process.exitCode, 1);
  assert.ok(stdoutOutput.includes('Unknown CLI flag'));

  process.exitCode = originalExitCode;
});

test('runAgentCli validates schema types including finite numbers', async () => {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  const originalStdoutWrite = process.stdout.write;

  let stdoutOutput = '';
  process.stdout.write = (chunk) => {
    stdoutOutput += chunk;
  };

  // Invalid number (Infinity) passed against schema expecting number
  process.argv = ['node', 'script.js', JSON.stringify({ count: Infinity })];
  process.exitCode = 0;

  const schema = { count: 'number' };
  const dummyAgent = async (input) => ({ status: 'success', input });
  await runAgentCli(dummyAgent, schema);

  process.argv = originalArgv;
  process.stdout.write = originalStdoutWrite;

  assert.strictEqual(process.exitCode, 1);
  assert.ok(stdoutOutput.includes('CLI argument validation failed'));

  process.exitCode = originalExitCode;
});

test('runAgentCli succeeds with valid inputs matching schema', async () => {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  const originalStdoutWrite = process.stdout.write;

  let stdoutOutput = '';
  process.stdout.write = (chunk) => {
    stdoutOutput += chunk;
  };

  process.argv = ['node', 'script.js', JSON.stringify({ count: 10, name: '  valid  ' })];
  process.exitCode = 0;

  const schema = { count: 'number', name: 'string' };
  const dummyAgent = async (input) => ({ status: 'success', input });
  await runAgentCli(dummyAgent, schema);

  process.argv = originalArgv;
  process.stdout.write = originalStdoutWrite;

  assert.strictEqual(process.exitCode, 0);
  assert.ok(stdoutOutput.includes('success'));

  process.exitCode = originalExitCode;
});
