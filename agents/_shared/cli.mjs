import fs from 'node:fs';
import path from 'node:path';
import { createLogger, parseTraceIdFlag, withCorrelationId } from './logger.mjs';

const log = createLogger('cli');

/**
 * Sanitizes a message string by replacing any sensitive environment variable values
 * with '[REDACTED]' and stripping out absolute or relative file paths in stack traces
 * to only show the filename.
 */
export function sanitizeErrorMessage(message) {
  if (!message || typeof message !== 'string') return message;

  let sanitized = message;

  // 1. Redact process.env values (ignoring short/empty or common boilerplate values)
  for (const val of Object.values(process.env)) {
    if (val && typeof val === 'string' && val.length >= 4) {
      // Escape special regex characters in the secret value
      const escaped = val.replace(/[-\/\\^$*+?.()|[^\]{}]/g, '\\$&');
      const regex = new RegExp(escaped, 'g');
      sanitized = sanitized.replace(regex, '[REDACTED]');
    }
  }

  // 2. Strip file paths in stack traces or messages, leaving only the filename.
  // Matches typical absolute paths like /foo/bar/file.js or C:\foo\bar\file.js
  sanitized = sanitized.replace(/(?:[a-zA-Z]:\\|\/)[^\s:\\/]+\/(?:[^\s:\\/]+\/)*([^\s:\\/]+)/g, '$1');

  return sanitized;
}

/**
 * Shared CLI entrypoint helper for modular VYNTHERYX monorepo agents.
 * Reads JSON payload from argv[2] (or stdin when piped) and invokes `runAgent`.
 */
export async function runAgentCli(runAgentFn, validationSchema = null) {
  // --trace-id is honoured wherever it appears; without it a UUID is
  // auto-generated. Either way the whole run (loader, validation, agent)
  // logs JSON lines carrying that one correlationId (issues #54/#56).
  let traceId = null;
  let args = process.argv.slice(2);
  try {
    ({ traceId, rest: args } = parseTraceIdFlag(args));
  } catch (e) {
    const err = { status: 'failed', error: 'Unknown CLI flag', details: sanitizeErrorMessage(e.message) };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }
  return withCorrelationId(traceId, () => runAgentCliInner(runAgentFn, validationSchema, args));
}

async function runAgentCliInner(runAgentFn, validationSchema, args) {
  log.info('cli.start');
  let raw = args[0] || '';
  
  if (raw.startsWith('-')) {
    const err = { status: 'failed', error: 'Unknown CLI flag', details: sanitizeErrorMessage(`Flag ${raw} is not supported`) };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  if (!raw && !process.stdin.isTTY) {
    raw = fs.readFileSync(0, 'utf8').trim();
  }

  let input = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch (e) {
    const err = { status: 'failed', error: 'Invalid JSON payload', details: sanitizeErrorMessage(e.message) };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  try {
    validateCliInput(input, validationSchema);
    sanitizeCliInput(input);
    log.info('cli.input_validated');
  } catch (e) {
    const err = { status: 'failed', error: 'CLI argument validation failed', details: sanitizeErrorMessage(e.message) };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  try {
    const result = await runAgentFn(input);
    log.info('cli.done', { status: result?.status ?? null });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result && result.status === 'failed') {
      process.exitCode = 1;
    }
  } catch (e) {
    const message = e && (e.stack || e.message) ? String(e.stack || e.message) : String(e);
    const err = { status: 'failed', error: 'Agent execution failed', details: sanitizeErrorMessage(message) };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
  }
}

/**
 * Sanitize string arguments in the CLI payload for safe shell and general usage.
 */
export function sanitizeCliInput(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (typeof val === 'string') {
      obj[key] = val.trim();
    } else if (val && typeof val === 'object') {
      sanitizeCliInput(val);
    }
  }
}

function validateCliInput(input, schema) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Payload must be a JSON object');
  }

  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  for (const key of Object.keys(input)) {
    if (forbidden.has(key)) {
      throw new Error(`Forbidden key detected: ${key}`);
    }
  }

  if (schema) {
    if (typeof schema !== 'object' || schema === null) {
      throw new Error('Validation schema must be an object');
    }
    const allowedKeys = new Set(Object.keys(schema));
    for (const key of Object.keys(input)) {
      if (!allowedKeys.has(key)) {
        throw new Error(`Unexpected key: ${key}`);
      }
    }
    for (const [key, expectedType] of Object.entries(schema)) {
      if (!(key in input)) continue;
      const value = input[key];
      if (!isTypeMatch(value, expectedType)) {
        throw new Error(`Invalid type for key "${key}": expected ${expectedType}`);
      }
    }
  }
}

function isTypeMatch(value, expected) {
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return false;
  }
}

export function walkSourceFiles(rootDir, extRegex, maxFiles = 2000) {
  const results = [];
  const skip = new Set(['node_modules', '.git', 'dist', 'data', 'bots-staging', '.next', 'build', 'target', '__pycache__']);
  const walk = (dir) => {
    if (results.length >= maxFiles || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (results.length >= maxFiles) break;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (extRegex.test(entry.name)) {
        results.push(full);
      }
    }
  };
  walk(rootDir);
  return results;
}
