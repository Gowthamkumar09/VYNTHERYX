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

import { auditWebPatch } from './visual-qa.js';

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

/** Task context so a patch can be checked against what it claims to do. */
export interface PatchGuardrailContext {
  title?: string;
  problem?: string;
  expectedBehavior?: string;
  acceptanceCriteria?: string[];
  category?: string;
  /** Previous file contents by relative path, for deletion-ratio guard. */
  previousFiles?: Record<string, string>;
  /** Human screenshot approval marker for website missions. */
  humanScreenshotApproved?: boolean;
}

/** Marker a human adds to a website issue after checking screenshots. */
export const SCREENSHOT_APPROVAL_RE =
  /screenshot[- ]approved\s*[:=]\s*(yes|true|@\S+)|\[x\][^\n]*screenshot/i;

export function hasHumanScreenshotApproval(
  context?: PatchGuardrailContext,
): boolean {
  if (context?.humanScreenshotApproved) return true;
  const text = [
    context?.problem ?? '',
    context?.expectedBehavior ?? '',
    ...(context?.acceptanceCriteria ?? []),
  ].join('\n');
  return SCREENSHOT_APPROVAL_RE.test(text);
}

/** Test locations actually executed by this repo's test commands. */
const EXECUTED_TEST_PATTERNS: RegExp[] = [
  /^apps\/api\/test\/[^/]+\.test\.ts$/, // npm test (node --test test/**/*.test.ts)
  /^agents\/[^/]+\/test\/[^/]+\.test\.mjs$/, // root npm test: scripts/run-agent-tests.mjs (incl. _shared)
  /^apps\/web\/test\/[^/]+\.test\.mjs$/, // root npm test: node --test apps/web/test/*.test.mjs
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

const WEBSITE_TASK_HINT =
  /\b(website|web\s?site|web\s?page|landing\s?page|front[- ]?end|dashboard\s+(ui|design|redesign)|ui\s+(redesign|design|aesthetic)|redesign\b[^.]*\b(page|site|website|ui|dashboard)|luxury\s+aesthetic|mobile\s+perfect)\b/i;

/** True when the task claims website/design work (e.g. mission #50). */
export function isWebsiteDesignTask(
  context?: PatchGuardrailContext,
): boolean {
  if (!context) return false;
  const text = [
    context.title ?? '',
    context.problem ?? '',
    context.expectedBehavior ?? '',
    ...(context.acceptanceCriteria ?? []),
  ].join('\n');
  return WEBSITE_TASK_HINT.test(text);
}

function isWebFile(rel: string): boolean {
  return rel.startsWith('apps/web/') && !isTestFile(rel);
}

function isDocsOrReport(rel: string): boolean {
  return (
    rel.endsWith('.md') ||
    rel.startsWith('docs/') ||
    rel.startsWith('reports/')
  );
}

/**
 * A test that only asserts values it defined itself proves nothing about
 * the real code (overnight commit 824c845 closed mission #50 with a mock
 * 401 object and a 'luxury-dark' string). Real tests import the subject
 * under test, or reach real files/processes/HTTP through node builtins.
 */
function isSelfAssertingTest(content: string): boolean {
  if (!/\b(assert|expect|should)\b|self\.assert/.test(content)) {
    return false;
  }
  const sources: string[] = [];
  for (const m of content.matchAll(
    /(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g,
  )) {
    sources.push(m[1]);
  }
  for (const m of content.matchAll(
    /^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm,
  )) {
    sources.push(m[1] ?? m[2]);
  }
  const subjectAccess = new Set([
    'node:fs', 'fs', 'node:fs/promises', 'node:path', 'path',
    'node:child_process', 'child_process', 'node:http', 'http',
    'node:https', 'https', 'os', 'pathlib', 'subprocess', 'requests',
  ]);
  const harnessOnly = new Set([
    'node:test', 'node:assert', 'node:assert/strict', 'assert',
    'unittest', 'pytest', 'json', 'tempfile',
  ]);
  return !sources.some(
    (src) =>
      subjectAccess.has(src) ||
      (!harnessOnly.has(src) && !src.startsWith('node:')),
  );
}

export function checkPatchGuardrails(
  files: PatchFile[],
  context?: PatchGuardrailContext,
): GuardrailResult {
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
          'Test file is not executed by any test command (allowed: apps/api/test/*.test.ts, agents/*/test/*.test.mjs, applications/*/tests/test_*.py). Wire it into an executed suite instead; helper modules must not live under a test/ folder.',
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

    // 6. Mock-only / self-asserting tests: asserting a locally defined
    //    mock object or literal never touches the real code path.
    if (isExecutedTest(rel) && isSelfAssertingTest(content)) {
      violations.push({
        rule: 'self-asserting-test',
        path: rel,
        message:
          'Test only asserts mock/literal values defined inside the test itself; it imports no real code and proves nothing. Import the subject under test (or read real files / call the real API) and assert its actual behaviour.',
      });
    }
  }

  // 6a. Destructive-diff guard: a patch that deletes most of an existing
  //     file (bot da61a3d gutted App.tsx) is blocked, not shipped.
  //     Threshold: previous >= 40 lines and new content keeps < 40%.
  if (context?.previousFiles) {
    for (const file of files) {
      const rel = file.relativePath.replace(/\\/g, '/');
      const prev = context.previousFiles[rel];
      if (typeof prev !== 'string') continue;
      const prevLines = prev.split('\n').length;
      const newLines = (file.content ?? '').split('\n').length;
      if (prevLines >= 40 && newLines < prevLines * 0.4) {
        violations.push({
          rule: 'destructive-diff',
          path: rel,
          message:
            `Patch deletes ${Math.round((1 - newLines / prevLines) * 100)}% of ${rel} ` +
            `(${prevLines} -> ${newLines} lines). Destructive rewrites need human review; ` +
            'make the smallest verified slice instead of replacing the file.',
        });
      }
    }
  }

  // 6b. Visual QA gate: any web patch must keep the real shell/pages,
  //     real /api/v1 endpoints, non-empty errors and mobile/contrast/
  //     heading safeguards. Bot da61a3d gutted the shell behind fake
  //     endpoints and mock data while tests passed; that cannot ship.
  for (const v of auditWebPatch(files).violations) violations.push(v);

  // 7. Relevant-diff gate (anti fake-done): a feature/bug/security patch
  //    made only of tests/docs/reports does not implement anything.
  //    Testing/documentation/research tasks may legitimately be test- or
  //    docs-only, so they are exempt here (rule 6 still applies).
  const category = (context?.category ?? '').toLowerCase();
  const exemptCategory = ['testing', 'documentation', 'research'].includes(
    category,
  );
  if (context && !exemptCategory && files.length > 0) {
    const rels = files.map((f) => f.relativePath.replace(/\\/g, '/'));
    const hasImplementation = rels.some(
      (rel) => !isTestFile(rel) && !isDocsOrReport(rel),
    );
    if (!hasImplementation) {
      violations.push({
        rule: 'no-relevant-diff',
        path: '(patch)',
        message:
          'Patch contains only tests/docs/reports for a non-testing task; no implementation file changed, so it cannot ship or close the issue as done. Change the real code path the task describes.',
      });
    }
    // 8. Website/design work must change real web files. A test or doc
    //    claiming a redesign (mission #50) is not a redesign.
    if (isWebsiteDesignTask(context) && !rels.some(isWebFile)) {
      violations.push({
        rule: 'website-mission-no-web-diff',
        path: '(patch)',
        message:
          'Website/design task patch changes no apps/web/ file, so the website is unchanged. Edit the real web UI (apps/web/src/...) and verify the web build; a mock test or doc cannot close a website mission.',
      });
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Stricter gate before an issue may be closed as done. Shipping a
 * research/docs slice is fine, but it must not close the whole issue:
 * closure needs a verified relevant diff in the closing commit, and a
 * website/design issue additionally needs a real apps/web/ change.
 */
export function checkIssueClosureGuardrails(
  files: PatchFile[],
  context?: PatchGuardrailContext,
): GuardrailResult {
  const base = checkPatchGuardrails(files, context);
  const violations = [...base.violations];
  const rels = files.map((f) => f.relativePath.replace(/\\/g, '/'));
  const category = (context?.category ?? '').toLowerCase();
  if (
    isWebsiteDesignTask(context) &&
    !rels.some(isWebFile) &&
    !violations.some((v) => v.rule === 'website-mission-no-web-diff')
  ) {
    violations.push({
      rule: 'website-mission-no-web-diff',
      path: '(patch)',
      message:
        'Website/design issue cannot close without an apps/web/ change in the closing commit; the website is unchanged. Keep the issue open until a real web diff ships.',
    });
  }
  // Website missions never close on bot say-so: a human must check
  // screenshots and add the approval marker to the issue first.
  // Acceptance criteria stay unchecked until then.
  if (isWebsiteDesignTask(context) && !hasHumanScreenshotApproval(context)) {
    violations.push({
      rule: 'website-mission-no-screenshot-approval',
      path: '(patch)',
      message:
        'Website/design issue cannot close without human screenshot approval. ' +
        'Ship the slice, keep the issue open with acceptance unchecked, and close ' +
        'only after a human adds "screenshot-approved: yes" to the issue.',
    });
  }
  if (
    category !== 'testing' &&
    category !== 'documentation' &&
    rels.length > 0 &&
    rels.every((rel) => isTestFile(rel) || isDocsOrReport(rel)) &&
    !violations.some((v) => v.rule === 'no-relevant-diff')
  ) {
    violations.push({
      rule: 'no-relevant-diff',
      path: '(patch)',
      message:
        'Issue cannot close on a tests/docs-only commit for a non-testing task; keep it open until the real code path changes.',
    });
  }
  return { ok: violations.length === 0, violations };
}

export function formatGuardrailViolations(result: GuardrailResult): string {
  return result.violations
    .map((v) => `[${v.rule}] ${v.path}: ${v.message}`)
    .join('; ');
}
