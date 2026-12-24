/**
 * Patch guardrails for autonomous (bot) commits.
 *
 * The daily engine's test gate only proves existing tests still pass; the
 * first bot commits showed that is not enough (a test file nothing runs,
 * an unbounded cache with arbitrary file reads, partial secret logging).
 * These checks run BEFORE a patch is written/committed and reject it with
 * a recorded reason. They are intentionally conservative pattern checks,
 * not a substitute for review.
 */

export interface PatchFile {
  relativePath: string;
  content: string;
}

export interface GuardrailViolation {
  rule: string;
  path: string;
  message: string;
}

export interface GuardrailResult {
  ok: boolean;
  violations: GuardrailViolation[];
}

/** Test locations actually executed by this repo's test commands. */
const EXECUTED_TEST_PATTERNS: RegExp[] = [
  /^apps\/api\/test\/[^/]+\.test\.ts$/, // npm test (node --test test/**/*.test.ts)
  /^agents\/_shared\/test\/[^/]+\.test\.mjs$/, // root npm test: node --test "agents/_shared/test/*.test.mjs"
  /^agents\/[^/]+\/test\/agent\.test\.mjs$/, // agents/registry.mjs test
  /^applications\/[^/]+\/tests\/test_[^/]+\.py$/, // python -m unittest discover
  /^packages\/[^/]+\/test\/[^/]+\.test\.ts$/,
  // Generated applications: verified by app-factory compile/test runners.
  /^applications\/[^/]+\/test\/[^/]+\.test\.mjs$/,
  /^applications\/[^/]+\/tests\/(test_[^/]+\.py|test_main\.(c|cpp)|TestRunner\.java|__init__\.py)$/,
];

const TEST_FILE_HINT =
  /(^|\/)(tests?|__tests__)(\/|$)|(\.|_|-)(test|spec)\.[a-z]+$|_test\.[a-z]+$/i;

function isTestFile(rel: string): boolean {
  return TEST_FILE_HINT.test(rel);
}

function isExecutedTest(rel: string): boolean {
  return EXECUTED_TEST_PATTERNS.some((re) => re.test(rel));
}

const CACHE_BOUND_HINT =
  /maxEntries|maxSize|MAX_[A-Z_]*CACHE|ttl|TTL|evict|expiresAt|storedAt/i;

const PATH_GUARD_HINT =
  /startsWith\([^)]*\+\s*path\.sep\)|allowedDir|ALLOWED_[A-Z_]*DIR|assertSafe|safeResolve/i;

const SECRET_LOG_HINT =
  /console\.(log|debug|info|warn|error)\([^)]*(process\.env|apiKey|api_key|secret|token|password|DATABASE_URL|maskValue|getEnvVar)/i;

const PARTIAL_MASK_HINT =
  /value\[0\]|charAt\(0\)|slice\(0,\s*[1-9]\)[^)]*\+[^)]*slice\(-/;

export function checkPatchGuardrails(files: PatchFile[]): GuardrailResult {
  const violations: GuardrailViolation[] = [];
  for (const file of files) {
    const rel = file.relativePath.replace(/\\/g, '/');
    const content = file.content ?? '';

    // 1. Tests that nothing executes give false confidence.
    if (isTestFile(rel) && !isExecutedTest(rel)) {
      violations.push({
        rule: 'unexecuted-test-file',
        path: rel,
        message:
          'Test file is not executed by any test command (allowed: apps/api/test/*.test.ts, agents/_shared/test/*.test.mjs, agents/*/test/agent.test.mjs, applications/*/tests/test_*.py). Wire it into an executed suite instead.',
      });
    }

    // 2. Unbounded caches: a Map that is set but never bounded/expired.
    if (
      /new Map\s*\(/.test(content) &&
      /\.set\s*\(/.test(content) &&
      /cache/i.test(content) &&
      !CACHE_BOUND_HINT.test(content)
    ) {
      violations.push({
        rule: 'unbounded-cache',
        path: rel,
        message:
          'Cache has no size bound or TTL/eviction; it will grow forever and serve stale data. Declare maxEntries and ttlMs (see createBoundedCache).',
      });
    }

    // 3. Arbitrary file reads from caller-supplied paths.
    const readsFile =
      /\b(readFile|readFileSync|createReadStream)\s*\(/.test(content);
    const callerPath =
      /(input\.|req\.|request\.|params\.|query\.|body\.|modelPath|filePath|userPath)/.test(
        content,
      );
    if (readsFile && callerPath && !PATH_GUARD_HINT.test(content)) {
      violations.push({
        rule: 'arbitrary-file-read',
        path: rel,
        message:
          'Reads a caller-supplied file path without an allowed-directory check (resolve + startsWith(root + path.sep)). Restrict to an allowed directory and never return raw contents to untrusted callers.',
      });
    }

    // 4. Secret logging, including partial masks (first/last chars).
    if (SECRET_LOG_HINT.test(content) || PARTIAL_MASK_HINT.test(content)) {
      violations.push({
        rule: 'secret-logging',
        path: rel,
        message:
          'Logs a secret/env value or a partial mask of one. Log only the key name and presence; use a constant mask.',
      });
    }

    // 5. Workflow files cannot be pushed by the bot integration and must
    //    never be silently included in an autonomous patch.
    if (rel.startsWith('.github/workflows/')) {
      violations.push({
        rule: 'workflow-file',
        path: rel,
        message:
          'Autonomous patches must not modify .github/workflows/*; propose the exact lines for a human to apply.',
      });
    }
  }
  return { ok: violations.length === 0, violations };
}

export function formatGuardrailViolations(result: GuardrailResult): string {
  return result.violations
    .map((v) => `[${v.rule}] ${v.path}: ${v.message}`)
    .join('; ');
}
