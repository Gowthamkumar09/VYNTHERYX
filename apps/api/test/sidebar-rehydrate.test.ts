import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { GeneratedApplicationDTO } from '@vyntheryx/shared';
import { buildApp } from '../src/app.js';
import {
  bugRepairSummary,
  operatorResetState,
  repoGlobalHistory,
  repoGrowthProfiles,
  repoSchedulerHistory,
  scoreReadme,
} from '../src/engine/sidebar-rehydrate.js';

function fixtureRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-sidebar-c-'));
  fs.mkdirSync(path.join(root, 'applications', 'demo-app', 'tests'), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(root, 'applications', 'demo-app', 'README.md'),
    '# Demo App\n\nA real demo application with enough description text to pass the overview check for growth scoring purposes.\n\n## Install\n\nnpm install\n\n## Usage\n\n```bash\nnpm test\n```\n\nhttps://github.com/Gowthamkumar09/VYNTHERYX\n',
  );
  fs.writeFileSync(path.join(root, 'applications', 'demo-app', 'LICENSE'), 'MIT\n');
  fs.mkdirSync(path.join(root, 'reports', 'daily'), { recursive: true });
  fs.mkdirSync(path.join(root, 'reports', 'memory'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'reports', 'daily', '2026-12-31.md'),
    '# Report\n\n## Run 2026-12-30T23:47:52.157Z · trigger `schedule`\n\n- **Issues Discovered:** 10 · **Issues Created:** 1\n- **Tests Executed:** 3 (**Passed:** 3, **Failed:** 0)\n- **Created:** 1 · **Pushed:** 1 · **Verified on GitHub:** 1\nAll 25 agents invoked on real repo data: 25/25 completed clean.\n',
  );
  fs.writeFileSync(
    path.join(root, 'reports', 'memory', 'failures.jsonl'),
    '{"stage":"verify"}\n{"stage":"verify"}\nnot json\n',
  );
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.github', 'workflows', 'a.yml'),
    "name: A\non:\n  schedule:\n    - cron: '30 0 * * *'\n",
  );
  fs.writeFileSync(
    path.join(root, '.github', 'workflows', 'b.yml'),
    "name: B\non:\n  schedule:\n    - cron: '30 0 * * *'\n    - cron: '0 */6 * * *'\n",
  );
  return root;
}

const demoApp = {
  id: 'app-1',
  workspaceId: 'ws-1',
  name: 'Demo App',
  slug: 'demo-app',
  description: 'Demo description',
  category: 'Developer Tool',
  language: 'typescript',
  techStack: ['typescript'],
  rootPath: 'applications/demo-app',
  buildStatus: 'pending',
  testStatus: 'pending',
  deploymentStatus: 'not_deployed',
  previewPort: null,
  previewUrl: null,
  githubRepo: '',
  githubBranch: 'main',
  latestCommitSha: null,
  bugCount: 0,
  openBugCount: 0,
  buildLog: '',
  testLog: '',
  readmeMarkdown: '',
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
} as GeneratedApplicationDTO;

describe('sidebar Slice C repo rehydration', () => {
  it('growth profiles derive from committed README, live profiles win', () => {
    const root = fixtureRoot();
    const profiles = repoGrowthProfiles(root, 'ws-1', [demoApp], new Set());
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].readmeScore, 100);
    assert.deepEqual(profiles[0].targetCommunities, []);
    assert.match(profiles[0].readmeRecommendations[0], /Repo-derived/);
    assert.deepEqual(
      repoGrowthProfiles(root, 'ws-1', [demoApp], new Set(['app-1'])),
      [],
    );
    assert.equal(scoreReadme('', false, false).score, 0);
  });

  it('scheduler/global history parses reports and duplicate crons', () => {
    const root = fixtureRoot();
    const scheduler = repoSchedulerHistory(root);
    assert.equal(scheduler.persistedReportDays, 1);
    assert.equal(scheduler.runs[0].sweepClean, '25/25');
    assert.deepEqual(scheduler.duplicateCrons, [
      { cron: '30 0 * * *', workflows: 2 },
    ]);
    const global = repoGlobalHistory(root, 21);
    assert.equal(global.issuesDiscoveredInReports, 10);
    assert.equal(global.issuesCreatedInReports, 1);
    assert.equal(global.builtApplications, 21);
  });

  it('bug summary is counts only; reset state is honest', () => {
    const root = fixtureRoot();
    const summary = bugRepairSummary(root, []);
    assert.equal(summary.total, 0);
    assert.equal(summary.persistedFailureLessons, 2);
    assert.equal(summary.failureLessonsByStage.verify, 2);
    assert.equal(operatorResetState('cognitive', 0).persisted, false);
    assert.match(operatorResetState('thinkspaces', 1).note, /reset on restart/);
  });

  it('public bug summary opens, bug details and writes stay operator-locked', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: 'test-secret-token',
        envProviders: {
          groqApiKey: '',
          groqBaseUrl: 'https://api.groq.com/openai/v1',
          groqModel: 'openai/gpt-oss-120b',
          geminiApiKey: '',
          openaiApiKey: '',
          openaiBaseUrl: 'https://api.openai.com/v1',
          anthropicApiKey: '',
          ollamaBaseUrl: 'http://127.0.0.1:11434',
        },
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    const summary = await app.inject({ method: 'GET', url: '/api/v1/bugs/summary' });
    assert.equal(summary.statusCode, 200);
    assert.equal(typeof summary.json().summary.total, 'number');
    assert.equal(
      (await app.inject({ method: 'GET', url: '/api/v1/bugs' })).statusCode,
      401,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/v1/bugs/x/repair', payload: {} }))
        .statusCode,
      401,
    );
    for (const url of [
      '/api/v1/growth/overview',
      '/api/v1/global/overview',
      '/api/v1/scheduler/overview',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.ok(res.json().persistence || res.json().history?.repo, url);
    }
    await app.close();
  });
});
