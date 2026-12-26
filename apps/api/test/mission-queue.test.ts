import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  approveMission,
  claimQueuedMissions,
  createMission,
  getMission,
  loadMissions,
  missionExecutionTasks,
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
});
