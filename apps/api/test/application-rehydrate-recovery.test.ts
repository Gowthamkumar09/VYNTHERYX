import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  rehydrateApplicationsFromDisk,
  scanDiskApplications,
} from '../src/engine/application-rehydrate.js';
import { assessGenerationCompleteness } from '../src/engine/reliability.js';

/**
 * Phase 14 recovery: DB loss, corrupted/missing files and partial
 * generation must degrade to skipped/pending, never crash recovery.
 */
describe('application rehydrate recovery (Phase 14)', () => {
  let tempRoot: string;
  let applicationsDir: string;

  const writeApp = (slug: string, files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(applicationsDir, slug, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    }
  };

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-recovery-'));
    applicationsDir = path.join(tempRoot, 'applications');
    writeApp('good-app', {
      'vyntheryx.meta.json': JSON.stringify({ name: 'Good App', language: 'python' }),
      'README.md': '# Good App\n\nGood App does a real, complete thing.\n',
      'requirements.txt': '',
    });
    // Corrupted manifest JSON: README fallback, no crash.
    writeApp('corrupt-manifest', {
      'vyntheryx.meta.json': '{not json at all,,,',
      'README.md': '# Corrupt Manifest\n\nRecovered from the README alone here.\n',
    });
    // Manifest with wrong-typed fields (regression: used to throw on .trim()).
    writeApp('wrong-types', {
      'vyntheryx.meta.json': JSON.stringify({
        name: 123, description: { nested: true }, category: null,
        language: 42, techStack: 'not-an-array', createdAt: 999,
      }),
      'README.md': '# Wrong Types\n\nFields of the wrong type must not crash.\n',
      'package.json': '{"name":"wrong-types"}\n',
    });
    // Partial/interrupted generation: manifest only, no README/tests/license.
    writeApp('partial-app', {
      'vyntheryx.meta.json': JSON.stringify({ name: 'Partial App', language: 'python' }),
      'main.py': 'print("half generated")\n',
    });
    // Manifest path is a directory (unreadable as a file): skipped safely.
    fs.mkdirSync(path.join(applicationsDir, 'manifest-is-dir', 'vyntheryx.meta.json'), { recursive: true });
    writeApp('manifest-is-dir', {
      'README.md': '# Manifest Is Dir\n\nStill recoverable from the README text.\n',
    });
    // Empty folder + stray file: not apps, skipped.
    fs.mkdirSync(path.join(applicationsDir, 'empty-folder'), { recursive: true });
    fs.writeFileSync(path.join(applicationsDir, 'stray.txt'), 'not an app\n');
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('scan skips corrupted/missing pieces instead of crashing', () => {
    const apps = scanDiskApplications(applicationsDir);
    assert.deepEqual(
      apps.map((a) => a.slug),
      ['corrupt-manifest', 'good-app', 'manifest-is-dir', 'partial-app', 'wrong-types'],
    );
    assert.equal(apps.find((a) => a.slug === 'corrupt-manifest')?.name, 'Corrupt Manifest');
    const wrong = apps.find((a) => a.slug === 'wrong-types');
    assert.equal(wrong?.name, 'Wrong Types'); // README fallback, not "123"
    assert.equal(wrong?.language, 'nodejs'); // detected, not the numeric field
    assert.deepEqual(scanDiskApplications(path.join(tempRoot, 'does-not-exist')), []);
    assert.deepEqual(scanDiskApplications(path.join(applicationsDir, 'stray.txt')), []);
  });

  it('partial generation is classified resumable, not publishable', () => {
    const partialDir = path.join(applicationsDir, 'partial-app');
    const files = fs.readdirSync(partialDir);
    const assessment = assessGenerationCompleteness(files);
    assert.equal(assessment.status, 'partial');
    assert.equal(assessment.resumable, true);
    assert.ok(assessment.missing.includes('readme'));
    assert.ok(assessment.missing.includes('tests'));
  });

  it('one failing insert does not block rehydrating the rest', () => {
    const created: string[] = [];
    const store = {
      listWorkspaces: () => [{ id: 'ws1' }],
      listApplications: () => [],
      listApplicationTombstoneSlugs: () => [],
      getWorkspaceSettings: () => ({ githubOwner: 'o', githubRepo: 'r' }),
      createApplication: (params: { slug: string }) => {
        if (params.slug === 'good-app') throw new Error('simulated DB failure');
        created.push(params.slug);
        return { id: `id-${params.slug}` };
      },
      updateApplication: () => undefined,
    };
    const result = rehydrateApplicationsFromDisk(
      store as never,
      { applicationsDir },
      'ws1',
    );
    assert.equal(result.failed, 1);
    assert.equal(result.created, 4);
    assert.ok(!created.includes('good-app'));
  });

  it('DB loss: fresh empty database rehydrates the same library again', async () => {
    const listSlugs = async () => {
      const { app } = await buildApp({
        configOverrides: { dbPath: ':memory:', applicationsDir },
        masterKeyBuffer: crypto.randomBytes(32),
        disableScheduler: true,
      });
      try {
        const wsRes = await app.inject({ method: 'GET', url: '/api/v1/workspaces' });
        const wsId = wsRes.json().workspaces[0].id as string;
        const res = await app.inject({
          method: 'GET',
          url: `/api/v1/applications?workspaceId=${wsId}`,
        });
        assert.equal(res.statusCode, 200);
        return res.json().applications as Array<{ slug: string; buildStatus: string }>;
      } finally {
        await app.close();
      }
    };
    const first = await listSlugs();
    // Simulate total DB loss: brand-new empty DB, same disk truth.
    const afterLoss = await listSlugs();
    assert.deepEqual(
      afterLoss.map((a) => a.slug).sort(),
      first.map((a) => a.slug).sort(),
    );
    assert.equal(afterLoss.length, 5);
    // Honest after recovery: pending, never faked as verified.
    assert.ok(afterLoss.every((a) => a.buildStatus === 'pending'));
  });
});
