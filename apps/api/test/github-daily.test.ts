import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { buildApp } from '../src/app.js';
import { VYNTHERYX_BOT_BLUEPRINTS } from '../src/engine/bot-publisher.js';
import { runNpmCommand } from '../src/engine/daily-engineering.js';

const execFileAsync = promisify(execFile);

describe('VYNTHERYX GitHub Ecosystem, 12 Bot Repos & Job Queue', () => {
  it('verifies all 12 specialized bot blueprints build and pass their own node:test suites', async () => {
    assert.equal(VYNTHERYX_BOT_BLUEPRINTS.length, 12);
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-bots-'));
    try {
      for (const bp of VYNTHERYX_BOT_BLUEPRINTS) {
        const botDir = path.join(tmpRoot, bp.repoName);
        fs.mkdirSync(path.join(botDir, 'src'), { recursive: true });
        fs.mkdirSync(path.join(botDir, 'test'), { recursive: true });
        fs.writeFileSync(
          path.join(botDir, 'package.json'),
          JSON.stringify({ name: bp.repoName.toLowerCase(), type: 'module' }),
        );
        fs.writeFileSync(path.join(botDir, 'src', 'agent.mjs'), bp.coreLogicCode);
        fs.writeFileSync(path.join(botDir, 'test', 'agent.test.mjs'), bp.testCode);

        await execFileAsync(process.execPath, ['--check', 'src/agent.mjs'], {
          cwd: botDir,
        });
        const res = await execFileAsync(
          process.execPath,
          ['--test', 'test/agent.test.mjs'],
          { cwd: botDir },
        );
        assert.equal(typeof res.stdout, 'string');
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces secret scanning, job queue persistence, and ecosystem API contracts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-eco3-'));
    const { app, runtime } = await buildApp({
      disableScheduler: true,
      masterKeyBuffer: crypto.randomBytes(32),
      configOverrides: {
        dbPath: ':memory:',
        rootDir: tmpDir,
        applicationsDir: path.join(tmpDir, 'applications'),
        reportsDir: path.join(tmpDir, 'reports'),
        documentationDir: path.join(tmpDir, 'documentation'),
        bugReportsDir: path.join(tmpDir, 'bug-reports'),
        githubToken: '',
      },
    });

    try {
      const ws = runtime.store.listWorkspaces()[0];

      // Secret block checks
      fs.writeFileSync(
        path.join(tmpDir, 'leak.ts'),
        'export const key = "' + 'AIza' + 'SyAbcdefghijklmnopqrstuvwxyz123456";',
      );
      assert.throws(
        () => runtime.ecosystem.scanRepoFilesForSecrets(tmpDir, ['leak.ts']),
        /Security block/,
      );
      assert.throws(
        () => runtime.ecosystem.scanRepoFilesForSecrets(tmpDir, ['.env']),
        /Security block/,
      );

      // Job queue claim & update
      const job = runtime.store.enqueueJob({
        workspaceId: ws.id,
        jobType: 'daily_autonomous_pipeline',
        payload: { test: true },
      });
      const claimed = runtime.store.claimNextQueuedJob('worker_test');
      assert.equal(claimed?.id, job.id);
      assert.equal(claimed?.status, 'running');
      assert.equal(claimed?.attempts, 1);

      // Ecosystem overview endpoint works cleanly even without GitHub token
      const ovRes = await app.inject({
        method: 'GET',
        url: `/api/v1/ecosystem/overview?workspaceId=${ws.id}`,
      });
      assert.equal(ovRes.statusCode, 200);
      const ovJson = ovRes.json();
      assert.equal(ovJson.overview.connected, false);
      assert.equal(ovJson.overview.mainRepo.fullName, 'Gowthamkumar09/VYNTHERYX');

      // Regression: a browser tab holding a pre-restart workspace id
      // used to 500 with "FOREIGN KEY constraint failed" when sync
      // inserted workspace_settings/issues for the stale id. It must
      // recover to the current workspace and still return page data.
      const staleRes = await app.inject({
        method: 'GET',
        url: '/api/v1/ecosystem/overview?workspaceId=ws_stale_after_restart',
      });
      assert.equal(staleRes.statusCode, 200);
      const staleJson = staleRes.json();
      assert.equal(staleJson.workspaceId, ws.id);
      assert.equal(staleJson.workspaceRecovered, true);
      assert.equal(staleJson.overview.mainRepo.fullName, 'Gowthamkumar09/VYNTHERYX');
      assert.equal(staleJson.schedule.enabled, true);
      assert.equal(typeof staleJson.hasAiProvider, 'boolean');
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes npm commands cleanly across platforms without Windows spawn EINVAL', async () => {
    const res = await runNpmCommand(['--version'], process.cwd(), 15000);
    assert.match(res.stdout.trim(), /^\d+\.\d+\.\d+/);
  });

  it('surfaces failing script output, not just npm lifecycle tail', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-npmfail-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name: 'npmfail',
          scripts: { test: 'node -e "console.log(\'REAL-FAILURE-MARKER\');process.exit(1)"' },
        }),
      );
      await assert.rejects(runNpmCommand(['test'], dir, 30000), (err: Error) => {
        assert.match(err.message, /Command failed: npm test/);
        assert.match(err.message, /REAL-FAILURE-MARKER/);
        return true;
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
