import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  approveMission,
  claimQueuedMissions,
  createMission,
  getMission,
  loadMissions,
  missionExecutionTasks,
  rehydrateMissionsFromGithub,
  transitionMission,
} from '../src/engine/mission-queue.js';

function tempReports(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-mission-'));
}

describe('mission control approval + execution queue', () => {
  it('planned -> approved -> queued -> running -> done with audit', () => {
    const dir = tempReports();
    const mission = createMission(dir, 'Improve website speed and add tests');
    assert.equal(mission.status, 'planned');
    assert.ok(mission.plan.tasks.length >= 3);

    const queued = approveMission(dir, mission.id);
    assert.equal(queued.status, 'queued');
    assert.ok(queued.approvedAt);
    assert.deepEqual(
      queued.audit.map((e) => e.to),
      ['planned', 'approved', 'queued'],
    );
    assert.ok(fs.existsSync(path.join(dir, 'missions', 'queue.json')));
    assert.ok(fs.existsSync(path.join(dir, 'missions', 'audit.jsonl')));

    const claimed = claimQueuedMissions(dir, 1);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].status, 'running');

    const tasks = missionExecutionTasks(claimed[0], 'o/VYNTHERYX', 2);
    assert.equal(tasks.length, 2);
    assert.ok(tasks.every((t) => t.missionId === mission.id));
    assert.ok(tasks.every((t) => t.targetFiles.length >= 1));
    assert.ok(tasks.every((t) => t.acceptanceCriteria.length >= 2));

    const done = transitionMission(dir, mission.id, 'done', 'verified', {
      nextTaskIndex: claimed[0].plan.tasks.length,
    });
    assert.equal(done.status, 'done');
    assert.equal(loadMissions(dir)[0].status, 'done');
    assert.throws(() => approveMission(dir, mission.id), /cannot move/);
  });

  it('reject, cancel and retry transitions are guarded', () => {
    const dir = tempReports();
    const a = createMission(dir, 'Mission A security');
    assert.equal(
      transitionMission(dir, a.id, 'rejected', 'no').status,
      'rejected',
    );
    const b = createMission(dir, 'Mission B testing');
    approveMission(dir, b.id);
    assert.equal(
      transitionMission(dir, b.id, 'cancelled', 'stop').status,
      'cancelled',
    );
    const c = createMission(dir, 'Mission C website');
    approveMission(dir, c.id);
    claimQueuedMissions(dir, 1);
    transitionMission(dir, c.id, 'failed', 'none verified');
    assert.equal(
      transitionMission(dir, c.id, 'queued', 'retry').status,
      'queued',
    );
    assert.equal(getMission(dir, 'missing'), null);
  });

  it('API: public cannot approve (401), operator approves and queues', async () => {
    const reportsDir = tempReports();
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        reportsDir,
        apiToken: 'test-operator-token',
        githubToken: '',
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
    const auth = { authorization: 'Bearer test-operator-token' };
    try {
      const planned = await app.inject({
        method: 'POST',
        url: '/api/v1/advanced/mission/plan',
        headers: auth,
        payload: { goal: 'Improve website speed and add tests' },
      });
      assert.equal(planned.statusCode, 200);
      const id = planned.json().mission.id as string;
      assert.equal(planned.json().mission.status, 'planned');

      const denied = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/approve`,
      });
      assert.equal(denied.statusCode, 401);

      const deniedList = await app.inject({
        method: 'GET',
        url: '/api/v1/advanced/missions',
      });
      assert.equal(deniedList.statusCode, 401);

      const approved = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/approve`,
        headers: auth,
      });
      assert.equal(approved.statusCode, 200);
      assert.equal(approved.json().mission.status, 'queued');
      // No GitHub token in test: bridge note is honest, mission stays queued.
      assert.match(approved.json().mission.executionNote, /queued/);

      const list = await app.inject({
        method: 'GET',
        url: '/api/v1/advanced/missions',
        headers: auth,
      });
      assert.equal(list.statusCode, 200);
      assert.equal(list.json().counts.queued, 1);

      const cancelled = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/cancel`,
        headers: auth,
      });
      assert.equal(cancelled.json().mission.status, 'cancelled');
    } finally {
      await app.close();
    }
  });

  it('rehydrates queue from bridged GitHub issues after disk reset', async () => {
    const dir = tempReports(); // empty: Render restart wiped queue.json
    const issue = {
      number: 56,
      title: '[Mission] Add structured logging issue #54',
      body:
        '## Problem / Improvement\nOperator-approved Mission Control mission ' +
        '8b57b9bb-5741-4acc-b9d7-a0e1faff6944. Goal: Add structured logging issue #54. ' +
        'Plan stages: 1. Research and scope: Add structured logging issue #54 ' +
        '2. Add structured logging with correlation IDs to shared modules ' +
        '3. Implement smallest verified slice 4. Document honestly and draft release notes',
      state: 'open',
      html_url: 'https://github.com/Gowthamkumar09/VYNTHERYX/issues/56',
      created_at: '2026-12-30T09:47:21Z',
      updated_at: '2026-12-30T09:47:21Z',
    };
    const closed = {
      ...issue,
      number: 40,
      title: '[Mission] Old finished mission',
      body: issue.body.replace(
        '8b57b9bb-5741-4acc-b9d7-a0e1faff6944',
        '11111111-2222-4333-8444-555555555555',
      ).replaceAll('Add structured logging issue #54', 'Old finished mission'),
      state: 'closed',
      html_url: 'https://github.com/Gowthamkumar09/VYNTHERYX/issues/40',
    };
    const noise = [
      { ...issue, number: 54, title: 'Add structured logging', body: 'plain issue' },
      { ...issue, number: 57, pull_request: { url: 'x' } },
    ];
    let calls = 0;
    const fakeFetch = async () => {
      calls++;
      return {
        ok: true,
        status: 200,
        json: async () => [issue, closed, ...noise],
      };
    };
    const first = await rehydrateMissionsFromGithub(
      dir, 'Gowthamkumar09/VYNTHERYX', 'tok', fakeFetch as any, 1_000_000,
    );
    assert.equal(first.error, null);
    assert.equal(first.rehydrated, 2);
    const restored = first.missions.find((m) => m.issue?.number === 56)!;
    assert.equal(restored.status, 'queued'); // honest: not running
    assert.equal(restored.goal, 'Add structured logging issue #54');
    assert.equal(restored.plan.tasks.length, 4);
    assert.equal(restored.nextTaskIndex, 0);
    assert.match(restored.executionNote, /Recovered from GitHub issue #56/);
    assert.match(restored.executionNote, /not running yet/);
    assert.equal(
      first.missions.find((m) => m.issue?.number === 40)!.status,
      'done',
    );
    assert.equal(loadMissions(dir).length, 2);

    // Throttled: immediate second poll does not hit GitHub again.
    const second = await rehydrateMissionsFromGithub(
      dir, 'Gowthamkumar09/VYNTHERYX', 'tok', fakeFetch as any, 1_001_000,
    );
    assert.equal(calls, 1);
    assert.equal(second.missions.length, 2);

    // Cancelled locally is never resurrected by a later rehydration.
    transitionMission(dir, restored.id, 'cancelled', 'stop');
    const third = await rehydrateMissionsFromGithub(
      dir, 'Gowthamkumar09/VYNTHERYX', 'tok', fakeFetch as any, 2_000_000,
    );
    assert.equal(third.rehydrated, 0);
    assert.equal(
      third.missions.find((m) => m.id === restored.id)!.status,
      'cancelled',
    );

    // GitHub failure keeps the local queue, surfaces the error.
    const failing = await rehydrateMissionsFromGithub(
      dir, 'Gowthamkumar09/VYNTHERYX', 'tok',
      (async () => { throw new Error('network down'); }) as any,
      3_000_000,
    );
    assert.equal(failing.missions.length, 2);
    assert.match(failing.error ?? '', /network down/);
  });

  it('githubToken falls back to VYNTHERYX_GITHUB_PAT alias', () => {
    const saved = { ...process.env };
    try {
      delete process.env.GITHUB_TOKEN;
      process.env.VYNTHERYX_GITHUB_PAT = ' alias-pat ';
      assert.equal(loadConfig().githubToken, 'alias-pat');
      process.env.GITHUB_TOKEN = ' primary-token ';
      assert.equal(loadConfig().githubToken, 'primary-token');
      delete process.env.GITHUB_TOKEN;
      delete process.env.VYNTHERYX_GITHUB_PAT;
      assert.equal(loadConfig().githubToken, '');
    } finally {
      process.env = saved;
    }
  });

  it('retry re-bridges an already-queued mission; public retry is 401', async () => {
    const reportsDir = tempReports();
    const { app, runtime } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        reportsDir,
        apiToken: 'test-operator-token',
        githubToken: '',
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
    const auth = { authorization: 'Bearer test-operator-token' };
    try {
      const planned = await app.inject({
        method: 'POST',
        url: '/api/v1/advanced/mission/plan',
        headers: auth,
        payload: { goal: 'Redesign website luxury aesthetic' },
      });
      const id = planned.json().mission.id as string;
      const approved = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/approve`,
        headers: auth,
      });
      assert.equal(approved.json().mission.status, 'queued');
      assert.equal(approved.json().mission.issue, null);
      assert.match(approved.json().mission.executionNote, /Retry GitHub bridge/);

      const denied = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/retry`,
      });
      assert.equal(denied.statusCode, 401);

      // Token added later: bridge now succeeds on Retry, mission stays queued.
      (runtime.ecosystem as any).createOrReuseIssue = async () => ({
        issue: {
          issueNumber: 99,
          htmlUrl: 'https://github.com/Gowthamkumar09/VYNTHERYX/issues/99',
        },
        created: true,
      });
      const retried = await app.inject({
        method: 'POST',
        url: `/api/v1/advanced/missions/${id}/retry`,
        headers: auth,
      });
      assert.equal(retried.statusCode, 200);
      assert.equal(retried.json().mission.status, 'queued');
      assert.equal(retried.json().mission.issue.number, 99);
      assert.match(retried.json().mission.executionNote, /bridged to GitHub issue #99/);
      assert.ok(!JSON.stringify(retried.json()).includes('alias-pat'));
    } finally {
      await app.close();
    }
  });
});
