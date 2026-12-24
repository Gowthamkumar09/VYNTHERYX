import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig, parseBooleanEnv, parseIntEnv } from '../src/config.js';
import { DailyAutonomousScheduler, getIstParts } from '../src/engine/scheduler.js';

const emptyProviders = {
  groqApiKey: '',
  groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b',
  geminiApiKey: '',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

const schedulerOff = {
  enabled: false,
  tickMs: 30_000,
  discoveryIntervalMs: 6 * 60 * 60 * 1000,
  dailyHourIst: 6,
  dailyMinuteIst: 0,
  jobGapMs: 0,
};

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe('24/7 config', () => {
  it('parses booleans and clamps integers', () => {
    assert.equal(parseBooleanEnv('1'), true);
    assert.equal(parseBooleanEnv(' TRUE '), true);
    assert.equal(parseBooleanEnv('0'), false);
    assert.equal(parseBooleanEnv(undefined), false);
    assert.equal(parseIntEnv('99999', 4310, 1, 65535), 65535);
    assert.equal(parseIntEnv('nope', 4310, 1, 65535), 4310);
    assert.equal(parseIntEnv('', 6, 1, 168), 6);
  });

  it('production binds 0.0.0.0:$PORT, scheduler opt-in with sane defaults', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        PORT: '10000',
        HOST: undefined,
        VYNTHERYX_SCHEDULER: undefined,
        VYNTHERYX_DISCOVERY_INTERVAL_HOURS: undefined,
      },
      () => {
        const config = loadConfig();
        assert.equal(config.isProduction, true);
        assert.equal(config.host, '0.0.0.0');
        assert.equal(config.port, 10000);
        assert.equal(config.scheduler.enabled, false);
        assert.equal(config.scheduler.discoveryIntervalMs, 6 * 3600_000);
        assert.equal(config.scheduler.dailyHourIst, 6);
      },
    );
    withEnv(
      {
        NODE_ENV: 'production',
        VYNTHERYX_SCHEDULER: '1',
        VYNTHERYX_DISCOVERY_INTERVAL_HOURS: '12',
        VYNTHERYX_DAILY_HOUR_IST: '5',
        VYNTHERYX_JOB_GAP_SECONDS: '30',
      },
      () => {
        const config = loadConfig();
        assert.equal(config.scheduler.enabled, true);
        assert.equal(config.scheduler.discoveryIntervalMs, 12 * 3600_000);
        assert.equal(config.scheduler.dailyHourIst, 5);
        assert.equal(config.scheduler.jobGapMs, 30_000);
      },
    );
    withEnv({ NODE_ENV: undefined, HOST: undefined, PORT: undefined }, () => {
      const config = loadConfig();
      assert.equal(config.isProduction, false);
      assert.equal(config.host, '127.0.0.1');
      assert.equal(config.port, 4310);
    });
  });
});

describe('production auth fails closed', () => {
  it('no token in production: public view open, sensitive API 401 even from loopback', async () => {
    const { app } = await buildApp({
      configOverrides: {
        nodeEnv: 'production',
        isProduction: true,
        dbPath: ':memory:',
        apiToken: '',
        scheduler: schedulerOff,
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    const health = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '203.0.113.10',
    });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().environment, 'production');
    assert.equal(health.json().schedulerEnabled, false);
    assert.ok(!health.body.includes('token'));

    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/workspaces' })).statusCode, 200);
    const loopback = await app.inject({ method: 'GET', url: '/api/v1/providers' });
    assert.equal(loopback.statusCode, 401);
    assert.match(loopback.json().error, /VYNTHERYX_API_TOKEN/);
    await app.close();
  });

  it('token set in production: public view open, sensitive bearer token required and accepted', async () => {
    const { app } = await buildApp({
      configOverrides: {
        nodeEnv: 'production',
        isProduction: true,
        dbPath: ':memory:',
        apiToken: 'prod-test-token',
        scheduler: schedulerOff,
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/workspaces' })).statusCode, 200);
    const unauth = await app.inject({ method: 'GET', url: '/api/v1/providers' });
    assert.equal(unauth.statusCode, 401);
    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/workspaces',
      headers: { authorization: 'Bearer prod-test-token' },
    });
    assert.equal(ok.statusCode, 200);
    await app.close();
  });
});

describe('in-process scheduler', () => {
  it('is off by default and only runs when opted in', async () => {
    const off = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: '',
        scheduler: schedulerOff,
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
    });
    assert.equal(off.runtime.scheduler.isEnabled, false);
    assert.equal(off.runtime.scheduler.isRunning, false);
    await off.app.close();

    const on = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: '',
        scheduler: { ...schedulerOff, enabled: true, tickMs: 60_000 },
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
    });
    assert.equal(on.runtime.scheduler.isEnabled, true);
    assert.equal(on.runtime.scheduler.isRunning, true);
    await on.app.close();
    assert.equal(on.runtime.scheduler.isRunning, false);
  });

  it('tick enqueues the daily job once (no duplicates) and survives job errors', async () => {
    const now = new Date();
    const ist = getIstParts(now);
    const enqueued: Array<Record<string, unknown>> = [];
    const jobs: Array<Record<string, unknown>> = [];
    const store = {
      listWorkspaces: () => [{ id: 'ws1' }],
      getWorkspaceSettings: () => ({ dailyScheduleEnabled: true }),
      hasRunForIstDate: () => false,
      listJobs: () => jobs,
      enqueueJob: (job: Record<string, unknown>) => {
        enqueued.push(job);
        jobs.push({ ...job, status: 'queued' });
      },
      listResearchSources: () => [],
      claimNextQueuedJob: () => null,
    };
    const gateway = { hasConfiguredProvider: () => true };
    const config = {
      scheduler: {
        ...schedulerOff,
        enabled: true,
        dailyHourIst: ist.hour,
        dailyMinuteIst: 0,
      },
    };
    const scheduler = new DailyAutonomousScheduler(
      store as never,
      gateway as never,
      {} as never,
      {} as never,
      config as never,
    );
    await scheduler.tick(now);
    await scheduler.tick(now);
    assert.equal(
      enqueued.filter((j) => j.jobType === 'daily_autonomous_pipeline').length,
      1,
    );

    // A throwing job is dead-lettered, not fatal; the worker recovers.
    const statuses: Array<Record<string, unknown>> = [];
    let claimCount = 0;
    const failingStore = {
      claimNextQueuedJob: () =>
        claimCount++ === 0
          ? {
              id: 'job1',
              workspaceId: 'ws1',
              jobType: 'daily_engineering_commits',
              payload: {},
              attempts: 3,
              maxAttempts: 3,
            }
          : null,
      updateJobStatus: (_id: string, patch: Record<string, unknown>) =>
        statuses.push(patch),
      appendExecutionEvent: () => undefined,
    };
    const failing = new DailyAutonomousScheduler(
      failingStore as never,
      gateway as never,
      {} as never,
      {} as never,
      config as never,
    );
    failing.attachDailyEngineering({
      runDailyWorkflow: async () => {
        throw new Error('boom');
      },
    } as never);
    await failing.processNextQueuedJob();
    assert.equal(statuses[0]?.status, 'dead_letter');
    await failing.processNextQueuedJob(); // no throw, worker recovered
  });
});
