import fs from 'node:fs';
import path from 'node:path';

/**
 * Shared CLI entrypoint helper for modular VYNTHERYX monorepo agents.
 * Reads JSON payload from argv[2] (or stdin when piped) and invokes `runAgent`.
 *
 * The function now performs strict validation of the supplied JSON payload.
 * Callers can optionally provide a validation schema that whitelists allowed
 * keys and their expected primitive types. If no schema is supplied, a generic
 * safety check ensures the payload is a plain object without prototype‑polluting
 * keys.
 */
export async function runAgentCli(runAgentFn, validationSchema = null) {
  // ---------------------------------------------------------------------
  // 1️⃣ Retrieve raw input (CLI argument or piped stdin)
  // ---------------------------------------------------------------------
  let raw = process.argv[2] || '';
  
  // Check for unknown raw CLI flags before parsing JSON
  if (raw.startsWith('-')) {
    const err = { status: 'failed', error: 'Unknown CLI flag', details: `Flag ${raw} is not supported` };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  if (!raw && !process.stdin.isTTY) {
    raw = fs.readFileSync(0, 'utf8').trim();
  }

  // ---------------------------------------------------------------------
  // 2️⃣ Parse JSON safely
  // ---------------------------------------------------------------------
  let input = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch (e) {
    const err = { status: 'failed', error: 'Invalid JSON payload', details: e.message };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  // ---------------------------------------------------------------------
  // 3️⃣ Validate and sanitize the parsed payload
  // ---------------------------------------------------------------------
  try {
    validateCliInput(input, validationSchema);
    sanitizeCliInput(input);
  } catch (e) {
    const err = { status: 'failed', error: 'CLI argument validation failed', details: e.message };
    process.stdout.write(`${JSON.stringify(err, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  // ---------------------------------------------------------------------
  // 4️⃣ Execute the agent logic
  // ---------------------------------------------------------------------
  const result = await runAgentFn(input);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result && result.status === 'failed') {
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

/**
 * Validate CLI input against a whitelist schema.
 *
 * @param {any} input - The parsed JSON payload.
 * @param {Object|null} schema - Optional validation schema.
 * @throws {Error} If validation fails.
 */
function validateCliInput(input, schema) {
  // Must be a plain object (no arrays, primitives, functions, etc.)
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Payload must be a JSON object');
  }

  // Disallow prototype‑polluting keys regardless of schema
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  for (const key of Object.keys(input)) {
    if (forbidden.has(key)) {
      throw new Error(`Forbidden key detected: ${key}`);
    }
  }

  // If a schema is supplied, enforce whitelist and type checking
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

/**
 * Helper that checks whether a value matches an expected primitive type.
 * Supports "string", "number", "boolean", "object", "array", "null".
 * Numbers are strictly verified using Number.isFinite.
 */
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

/**
 * Recursively collects source files excluding build, dependency, git, and DB directories.
 */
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
