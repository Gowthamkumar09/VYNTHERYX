import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractTargetFiles,
  issuePriorityTier,
  loadIssueSeeds,
  mergeSeededAndDiscovery,
  seedTasksFromIssues,
  isMissionIssue,
  isNonWorkIssue,
  type IssueSeedInput,
} from '../src/engine/issue-driven.js';
import type { SharedMemory } from '../src/engine/shared-memory.js';

const repo = 'Gowthamkumar09/VYNTHERYX';
const issue = (partial: Partial<IssueSeedInput>): IssueSeedInput => ({
  repoFullName: repo,
  issueNumber: 1,
  title: 'Something',
  body: '',
  labels: [],
  state: 'open',
  ...partial,
});

const openIssues: IssueSeedInput[] = [
  issue({ issueNumber: 17, title: 'Add C++ agent tests', category: 'testing' }),
  issue({ issueNumber: 26, title: 'Credential handling: validate on save', category: 'security' }),
  issue({ issueNumber: 34, title: 'Database agent dbPath is unvalidated' }),
  issue({ issueNumber: 8, title: 'Manifest schema rejects real manifests' }),
  issue({ issueNumber: 33, title: 'AI/ML agent CLI input validation missing' }),
  issue({ issueNumber: 6, title: 'Shared CLI argument validation not wired' }),
  issue({ issueNumber: 22, title: 'Security documentation incomplete', category: 'documentation' }),
  issue({ issueNumber: 36, title: 'CLI validation duplicate', state: 'closed' }),
];

test('priority ordering: CLI validation, manifest, dbPath, credentials, rest', () => {
  const tasks = seedTasksFromIssues(openIssues, { maxTasks: 10 });
  assert.deepEqual(
    tasks.map((t) => t.sourceIssueNumber),
    [6, 33, 8, 34, 26, 22, 17],
  );
  assert.equal(tasks[0].priority, 'critical');
  assert.equal(tasks[0].assignedAgent, 'Security Agent');
});

test('closed issues never seed', () => {
  const tasks = seedTasksFromIssues(openIssues, { maxTasks: 10 });
  assert.ok(!tasks.some((t) => t.sourceIssueNumber === 36));
});

test('seeding respects maxTasks and allowed repos, dedupes duplicates', () => {
  const dup = issue({ issueNumber: 40, title: 'Shared CLI argument validation not wired' });
  const other = issue({ issueNumber: 41, repoFullName: 'x/y', title: 'CLI validation elsewhere' });
  const tasks = seedTasksFromIssues([...openIssues, dup, other], {
    maxTasks: 3,
    allowedRepos: new Set([repo]),
  });
  assert.deepEqual(tasks.map((t) => t.sourceIssueNumber), [6, 33, 8]);
});

test('seeded task carries issue body, criteria and target files', () => {
  const [task] = seedTasksFromIssues(
    [issue({ issueNumber: 6, title: 'CLI validation', body: 'Fix apps/api/src/cli-daily.ts and agents/python/agent.ts please' })],
    { maxTasks: 1 },
  );
  assert.match(task.problem, /issue #6/);
  assert.deepEqual(task.targetFiles, ['apps/api/src/cli-daily.ts', 'agents/python/agent.ts']);
  assert.deepEqual(extractTargetFiles('no paths here'), []);
});

const memory: SharedMemory = {
  recentReportSummaries: [],
  recentTaskTitles: ['Add rate limiter to API gateway'],
  failedTaskTitles: [],
  openIssueTitles: openIssues.filter((i) => i.state === 'open').map((i) => i.title),
};

test('discovery fills remaining slots; seeded first', () => {
  const seeded = seedTasksFromIssues(openIssues, { maxTasks: 2 });
  const merged = mergeSeededAndDiscovery(
    seeded,
    [{ title: 'Cache compiled agent manifests in memory' }, { title: 'Add request tracing spans' }],
    3,
    memory,
  );
  assert.deepEqual(
    merged.tasks.map((t) => t.title),
    [seeded[0].title, seeded[1].title, 'Cache compiled agent manifests in memory'],
  );
});

test('dedupe: discovery duplicating seeded or recent work is skipped', () => {
  const seeded = seedTasksFromIssues(openIssues, { maxTasks: 2 });
  const merged = mergeSeededAndDiscovery(
    seeded,
    [
      { title: 'Shared CLI argument validation not wired' },
      { title: 'Add rate limiter to API gateway' },
      { title: 'Manifest schema rejects real manifests' },
    ],
    10,
    memory,
  );
  // First duplicates a seeded task, second duplicates recent work: both
  // skipped. Third matches an open issue that was NOT seeded (slot cap):
  // open-issue titles no longer block discovery.
  assert.deepEqual(
    merged.skipped.map((s) => s.task.title).sort(),
    ['Add rate limiter to API gateway', 'Shared CLI argument validation not wired'],
  );
  assert.ok(merged.tasks.some((t) => t.title === 'Manifest schema rejects real manifests'));
});

test('fallback: no token uses local records with note', async () => {
  const load = await loadIssueSeeds({
    repoFullName: repo,
    token: null,
    fallbackIssues: openIssues,
  });
  assert.equal(load.source, 'fallback');
  assert.equal(load.issues, openIssues);
  assert.match(load.note ?? '', /no GitHub token/);
});

test('fallback: API error and network throw use local records', async () => {
  const errRes = await loadIssueSeeds({
    repoFullName: repo,
    token: 'x',
    fallbackIssues: openIssues,
    fetchImpl: async () => new Response('no', { status: 503 }),
  });
  assert.equal(errRes.source, 'fallback');
  assert.match(errRes.note ?? '', /503/);

  const thrown = await loadIssueSeeds({
    repoFullName: repo,
    token: 'x',
    fallbackIssues: openIssues,
    fetchImpl: async () => {
      throw new Error('socket hang up');
    },
  });
  assert.equal(thrown.source, 'fallback');
  assert.match(thrown.note ?? '', /unreachable/);
});

test('github load maps issues and excludes pull requests', async () => {
  const load = await loadIssueSeeds({
    repoFullName: repo,
    token: 'x',
    fallbackIssues: [],
    fetchImpl: async () =>
      new Response(
        JSON.stringify([
          { number: 6, title: 'CLI validation', body: 'b', state: 'open', html_url: 'u6', labels: [{ name: 'security' }] },
          { number: 50, title: 'A PR', body: '', state: 'open', html_url: 'u50', labels: [], pull_request: {} },
        ]),
        { status: 200 },
      ),
  });
  assert.equal(load.source, 'github');
  assert.equal(load.issues.length, 1);
  assert.equal(load.issues[0].issueNumber, 6);
  assert.deepEqual(load.issues[0].labels, ['security']);
});

test('state vault issue never seeds and does not eat a queue slot', () => {
  // Exact shape of the 2027-01-01 run: vault #68 was queued as work.
  const vault = issue({
    issueNumber: 68,
    title: '[VYNTHERYX STATE VAULT] encrypted operator state — do not edit',
  });
  const labelled = issue({ issueNumber: 69, title: 'Stored state', labels: ['do-not-edit'] });
  const real = issue({ issueNumber: 57, title: 'Add Groq JSON failure retry' });
  assert.equal(isNonWorkIssue(vault), true);
  assert.equal(isNonWorkIssue(labelled), true);
  assert.equal(isNonWorkIssue(real), false);
  const tasks = seedTasksFromIssues([vault, labelled, real], { maxTasks: 1 });
  assert.deepEqual(tasks.map((t) => t.sourceIssueNumber), [57]);
});

test('tier: security label beats generic enhancement', () => {
  assert.ok(
    issuePriorityTier(issue({ title: 'Fix injection flaw', category: 'security' })) <
      issuePriorityTier(issue({ title: 'Nice new dashboard', category: 'enhancement' })),
  );
});

test('approved [Mission] issue seeds first, ahead of security tiers', () => {
  const tasks = seedTasksFromIssues(
    [
      { repoFullName: 'o/r', issueNumber: 45, title: 'Add manifest cache invalidation', state: 'open' },
      { repoFullName: 'o/r', issueNumber: 50, title: '[Mission] Redesign website luxury aesthetic', state: 'open' },
      { repoFullName: 'o/r', issueNumber: 48, title: 'CLI input validation hardening', state: 'open' },
    ],
    { maxTasks: 2 },
  );
  assert.equal(tasks[0].sourceIssueNumber, 50);
  assert.equal(tasks[0].priority, 'critical');
  assert.equal(isMissionIssue({ title: '[Mission] x' }), true);
  assert.equal(isMissionIssue({ title: 'x', labels: ['mission'] }), true);
  assert.equal(isMissionIssue({ title: 'Mission statement cleanup' }), false);
});
