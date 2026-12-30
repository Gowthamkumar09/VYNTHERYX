import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixBranchName, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

const COMMIT_RE = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|security)(\([a-z0-9\-_]+\))?!?:\s+.+/;

export function isValidConventionalCommit(msg) {
  return COMMIT_RE.test(String(msg || '').trim());
}

const VAGUE_RE = /^(wip|update[ds]?|fix(es|ed)?|changes?|misc|stuff|temp|test|asdf|final|done|work|progress)\.?$/i;

// Quality over many messages. The score is an explicit deduction formula over
// checkable properties (not a model judgement): start at 100 per message,
// deduct for each defect, average. With no messages the score is null.
export function analyzeCommitMessages(messages = []) {
  const list = (Array.isArray(messages) ? messages : []).map((m) => String(typeof m === 'string' ? m : m?.message || ''));
  if (!list.length) {
    return { count: 0, conventionalRatio: null, averageScore: null, typeCounts: {}, issues: [], perMessage: [] };
  }
  const typeCounts = {};
  const perMessage = list.map((message) => {
    const [subject = '', ...rest] = message.split(/\r?\n/);
    const trimmed = subject.trim();
    const problems = [];
    let score = 100;
    const conventional = isValidConventionalCommit(trimmed);
    const type = conventional ? trimmed.match(COMMIT_RE)[1] : null;
    if (type) typeCounts[type] = (typeCounts[type] || 0) + 1;
    if (!conventional) { problems.push('not-conventional'); score -= 40; }
    const description = conventional ? trimmed.replace(/^[^:]+:\s*/, '') : trimmed;
    if (description.length < 10) { problems.push('subject-too-short'); score -= 20; }
    if (trimmed.length > 72) { problems.push('subject-over-72-chars'); score -= 15; }
    if (/\.$/.test(trimmed)) { problems.push('subject-ends-with-period'); score -= 5; }
    if (VAGUE_RE.test(description)) { problems.push('vague-subject'); score -= 25; }
    if (conventional && !/\([a-z0-9\-_]+\)/.test(trimmed)) { problems.push('no-scope'); score -= 5; }
    const hasBody = rest.some((l) => l.trim().length > 0);
    const breaking = /^[a-z]+(\([^)]+\))?!:/.test(trimmed) || /^BREAKING[ -]CHANGE:/m.test(message);
    const issueRefs = [...message.matchAll(/#(\d+)/g)].map((m) => `#${m[1]}`);
    return { subject: trimmed, conventional, type, breaking, hasBody, issueRefs, problems, score: Math.max(0, score) };
  });
  const issueCounts = {};
  for (const p of perMessage) for (const problem of p.problems) issueCounts[problem] = (issueCounts[problem] || 0) + 1;
  return {
    count: list.length,
    conventionalCount: perMessage.filter((p) => p.conventional).length,
    conventionalRatio: Math.round((perMessage.filter((p) => p.conventional).length / list.length) * 1000) / 1000,
    averageScore: Math.round((perMessage.reduce((s, p) => s + p.score, 0) / list.length) * 10) / 10,
    scoring: 'per message: 100 -40 non-conventional -25 vague -20 subject<10 chars -15 subject>72 chars -5 trailing period -5 no scope; averaged',
    typeCounts,
    breakingCount: perMessage.filter((p) => p.breaking).length,
    withBodyCount: perMessage.filter((p) => p.hasBody).length,
    issues: Object.entries(issueCounts).map(([problem, count]) => ({ problem, count })).sort((a, b) => b.count - a.count),
    perMessage,
  };
}

const BRANCH_PREFIXES = ['feat', 'feature', 'fix', 'bugfix', 'hotfix', 'docs', 'chore', 'refactor', 'test', 'ci', 'build', 'perf', 'security', 'release'];
const PROTECTED_BRANCHES = new Set(['main', 'master', 'develop', 'dev', 'staging', 'production']);

export function validateBranchName(name) {
  const branch = String(name || '').trim();
  const problems = [];
  if (!branch || branch === 'unknown' || branch === 'HEAD') {
    return { branch: branch || null, valid: null, protected: false, problems: ['branch unknown (detached HEAD or not a git repo); not judged'] };
  }
  if (PROTECTED_BRANCHES.has(branch)) return { branch, valid: true, protected: true, problems: [] };
  if (/\s/.test(branch)) problems.push('contains whitespace');
  if (/[A-Z]/.test(branch)) problems.push('contains uppercase; use lowercase kebab-case');
  if (branch.includes('..') || branch.includes('//') || branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.lock')) problems.push('invalid ref format (.., //, leading/trailing slash, or .lock suffix)');
  if (/[~^:?*[\\]/.test(branch)) problems.push('contains characters git forbids in refs (~ ^ : ? * [ \\)');
  const [prefix, ...rest] = branch.split('/');
  if (!rest.length) problems.push(`no prefix; use one of ${BRANCH_PREFIXES.join('/')} followed by /<slug>`);
  else if (!BRANCH_PREFIXES.includes(prefix)) problems.push(`prefix "${prefix}" is not a known type (${BRANCH_PREFIXES.join('/')})`);
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/.test(rest.join('/'))) problems.push('slug after the prefix should be lowercase kebab-case');
  if (branch.length > 60) problems.push('longer than 60 chars; shorten the slug');
  return { branch, valid: problems.length === 0, protected: false, problems };
}

// Parse `git status --short` output (string or lines) into a dirty summary.
export function summarizeDirtyTree(status) {
  const lines = (Array.isArray(status) ? status : String(status || '').split(/\r?\n/)).filter((l) => l.trim().length >= 3);
  const summary = {
    total: lines.length, staged: 0, unstaged: 0, untracked: 0, conflicted: 0,
    modified: 0, added: 0, deleted: 0, renamed: 0, byTopDirectory: {}, files: [],
  };
  for (const line of lines) {
    const x = line[0];
    const y = line[1];
    const file = line.slice(3).trim();
    const shown = file.includes(' -> ') ? file.split(' -> ').pop() : file;
    summary.files.push({ status: `${x}${y}`, file: shown });
    if (x === '?' && y === '?') summary.untracked += 1;
    else {
      if (x !== ' ' && x !== '?') summary.staged += 1;
      if (y !== ' ' && y !== '?') summary.unstaged += 1;
      if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) summary.conflicted += 1;
      if (x === 'M' || y === 'M') summary.modified += 1;
      if (x === 'A' || y === 'A') summary.added += 1;
      if (x === 'D' || y === 'D') summary.deleted += 1;
      if (x === 'R' || y === 'R') summary.renamed += 1;
    }
    const top = shown.includes('/') ? shown.split('/')[0] : '.';
    summary.byTopDirectory[top] = (summary.byTopDirectory[top] || 0) + 1;
  }
  summary.clean = summary.total === 0;
  return summary;
}

export async function runAgent(input = {}) {
  const cwd = input.targetDir || process.cwd();
  const branch = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).then((r) => r.stdout.trim()).catch(() => 'unknown');
  const status = await execFileAsync('git', ['status', '--short'], { cwd }).then((r) => r.stdout.trim()).catch(() => '');
  const commitValid = input.commitMessage ? isValidConventionalCommit(input.commitMessage) : true;
  const dirty = summarizeDirtyTree(status);
  const messages = input.commitMessages || (input.commitMessage ? [input.commitMessage] : []);
  const result = {
    status: commitValid ? 'completed' : 'failed',
    branch,
    branchCheck: validateBranchName(input.branchName || branch),
    dirtyFiles: dirty.total,
    dirty,
    commitValid,
    commitQuality: messages.length ? analyzeCommitMessages(messages) : null,
  };
  if (input.fix && (input.branchName || branch !== 'unknown')) {
    input = { ...input, branchName: input.branchName || branch };
    const fix = autofixBranchName(input.branchName);
    const before = result.branchCheck.problems.map(() => ({ rule: fix.applied[0]?.rule || 'branch-format' }));
    const afterCheck = validateBranchName(fix.fixedBranch);
    const after = afterCheck.problems.map(() => ({ rule: fix.applied[0]?.rule || 'branch-format' }));
    result.fix = { ...fix, branchCheckAfter: afterCheck, verification: verifyFix(before, after, fix.applied) };
  }
  return result;
}
