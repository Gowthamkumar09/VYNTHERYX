import fs from 'node:fs';
import path from 'node:path';
/**
 * Shared input validation and secret redaction for GitHub control /
 * ecosystem routes and engines (issue #3).
 *
 * Every validator throws {@link ValidationError} (HTTP 400) on malformed
 * input so route handlers never reach git or the GitHub API with
 * attacker-controlled identifiers, branch names, or file paths.
 */

export class ValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'VALIDATION_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function reject(message: string): never {
  throw new ValidationError(message);
}

function assertCleanString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    reject(`${label} is required and must be a non-empty string`);
  }
  if (value.includes('\0')) {
    reject(`${label} must not contain null bytes`);
  }
  // Fuzz-found (Slice 5): tabs/newlines/control chars were accepted in
  // relative paths. No legitimate identifier/path needs them.
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    reject(`${label} must not contain control characters`);
  }
  return value as string;
}

// GitHub logins: alphanumeric or single hyphens, max 39 chars,
// must not begin or end with a hyphen.
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
// Repository names: alphanumeric, '.', '-' or '_', max 100 chars.
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function assertGithubOwner(owner: unknown): string {
  const value = assertCleanString(owner, 'GitHub owner');
  if (!OWNER_PATTERN.test(value)) {
    reject(`Invalid GitHub owner: ${JSON.stringify(value)}`);
  }
  return value;
}

export function assertGithubRepo(repo: unknown): string {
  const value = assertCleanString(repo, 'GitHub repository');
  if (
    !REPO_PATTERN.test(value) ||
    value === '.' ||
    value === '..' ||
    value.endsWith('.git')
  ) {
    reject(`Invalid GitHub repository: ${JSON.stringify(value)}`);
  }
  return value;
}

export function assertGithubFullName(fullName: unknown): {
  owner: string;
  repo: string;
  fullName: string;
} {
  const value = assertCleanString(fullName, 'GitHub repository full name');
  const parts = value.split('/');
  if (parts.length !== 2) {
    reject(
      `Invalid GitHub repository full name (expected owner/repo): ${JSON.stringify(value)}`,
    );
  }
  const owner = assertGithubOwner(parts[0]);
  const repo = assertGithubRepo(parts[1]);
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/**
 * Validate a git branch name against a strict allowlist modelled on
 * `git check-ref-format`: no leading '-', '..', '//', '@{', control
 * characters, whitespace, or shell metacharacters.
 */
export function assertBranchName(branch: unknown): string {
  const value = assertCleanString(branch, 'Branch name');
  if (
    value.length > 255 ||
    value.startsWith('-') ||
    value.startsWith('/') ||
    value.endsWith('/') ||
    value.endsWith('.lock') ||
    value.includes('..') ||
    value.includes('//') ||
    value.includes('@{') ||
    // Strict allowlist: no whitespace, shell metacharacters or controls.
    !/^[A-Za-z0-9._/-]+$/.test(value)
  ) {
    reject(`Invalid branch name: ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * Validate a repository-relative file path: must be relative, must not
 * contain null bytes, backslashes, absolute/drive prefixes, or any
 * '.' / '..' traversal segment.
 */
export function assertRelativePath(relPath: unknown): string {
  const value = assertCleanString(relPath, 'File path');
  if (
    value.startsWith('/') ||
    value.startsWith('\\') ||
    /^[A-Za-z]:/.test(value) ||
    value.includes('\\')
  ) {
    reject(`Invalid relative file path: ${JSON.stringify(value)}`);
  }
  const segments = value.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    reject(`Invalid relative file path: ${JSON.stringify(value)}`);
  }
  return value;
}

// #13: credential format validation — reject empty/malformed tokens and
// anything containing whitespace or shell metacharacters before use.
export function assertGithubToken(token: unknown): string {
  const value = assertCleanString(token, 'GitHub token');
  if (value.length < 20 || value.length > 512 || !/^[A-Za-z0-9_\-.]+$/.test(value)) {
    reject('Invalid GitHub token format');
  }
  return value;
}

const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  // Authorization headers (Bearer / Basic / token schemes)
  [/(authorization\s*[:=]\s*)(?:bearer|basic|token)\s+\S+/gi, '$1[REDACTED]'],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]'],
  // Credentials embedded in URLs: https://user:pass@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s:]+:[^/@\s]+@/gi, '$1[REDACTED]@'],
  // GitHub tokens (classic, OAuth, server-to-server, fine-grained PAT)
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED]'],
  // AI provider keys
  [/\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED]'],
  [/\bgsk_[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]'],
  // key=value style secrets
  [
    /\b(api[_-]?key|access[_-]?token|auth[_-]?token|github[_-]?token|token|secret|password)\s*[:=]\s*\S+/gi,
    '$1=[REDACTED]',
  ],
];

/**
 * Redact credentials from arbitrary text before it reaches an error
 * response or a log line. `extraSecrets` covers exact known values
 * (e.g. the configured GitHub token) that may not match a pattern.
 */
export function redactSecrets(
  text: string,
  extraSecrets: Array<string | undefined | null> = [],
): string {
  let out = String(text);
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]');
      // Also redact the base64 form used in Basic auth headers.
      const basic = Buffer.from(`x-access-token:${secret}`).toString('base64');
      out = out.split(basic).join('[REDACTED]');
    }
  }
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Resolve rel inside root, rejecting traversal AND any symlink component
 * (VY-007). The root itself is operator-configured, so it is realpath'd
 * once; every component below it is lstat'd. lstat (not existsSync /
 * statSync) sees dangling symlinks, whose target does not exist yet —
 * existsSync returned false for them, the old helper returned the link
 * path, and a later writeFileSync created the outside target. Symlinks
 * are rejected outright, even ones pointing back inside the root: no
 * legitimate repo/app path here is a symlink, and allowing "inside"
 * links reopens chain/race escapes. A not-yet-existing tail (patch
 * write to a new file in new dirs) is allowed only below the deepest
 * existing, non-symlink ancestor. Callers must still re-validate
 * immediately before writing after any mkdir (TOCTOU is narrowed, not
 * eliminated — there is no portable openat2/O_NOFOLLOW-dir walk here).
 */
export function safeResolveWithin(rootDir: string, relPath: string): string {
  // Absolute/drive/backslash forms are rejected outright; '.' and empty
  // segments (./x, a//b) are dropped so canonicalisation cannot be used
  // to smuggle a '..' past assertRelativePath, which still sees it.
  if (typeof relPath !== 'string' || /^[/\\]/.test(relPath) || /^[A-Za-z]:/.test(relPath) || relPath.includes('\\')) {
    assertRelativePath(relPath);
  }
  const cleaned = relPath
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/');
  assertRelativePath(cleaned);
  let root: string;
  try {
    root = fs.realpathSync(rootDir);
  } catch {
    // Root does not exist yet (allowed for a pending write) — unless it
    // is a dangling symlink, which a later mkdir/write would follow out.
    let rootStat: fs.Stats | undefined;
    try {
      rootStat = fs.lstatSync(rootDir);
    } catch {
      rootStat = undefined;
    }
    if (rootStat?.isSymbolicLink()) {
      reject(`Symlink escapes workspace: ${relPath}`);
    }
    root = path.resolve(rootDir);
  }
  const full = path.resolve(root, cleaned);
  if (!full.startsWith(root + path.sep)) {
    reject(`Path escapes workspace: ${relPath}`);
  }
  let current = root;
  for (const segment of cleaned.split('/')) {
    current = path.join(current, segment);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return full; // new tail below a real ancestor
      if (code === 'ENOTDIR') reject(`Path escapes workspace: ${relPath}`);
      throw err;
    }
    if (stat.isSymbolicLink()) {
      reject(`Symlink escapes workspace: ${relPath}`);
    }
  }
  return full;
}
