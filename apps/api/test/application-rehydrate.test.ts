import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  parseAppManifest,
  platformDeploymentTarget,
  scanDiskApplications,
} from '../src/engine/application-rehydrate.js';

function writeDiskApp(
  applicationsDir: string,
  slug: string,
  files: Record<string, string>,
): void {
  const dir = path.join(applicationsDir, slug);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }
}

describe('application disk rehydration (DB reset persistence)', () => {
  let tempRoot: string;
  let applicationsDir: string;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-apps-'));
    applicationsDir = path.join(tempRoot, 'applications');
    writeDiskApp(applicationsDir, 'alpha-sdk', {
      'vyntheryx.meta.json': JSON.stringify({
        createdBy: 'VYNTHERYX AI',
        language: 'python',
        name: 'Alpha SDK',
        category: 'Developer Tool',
      }),
      'README.md':
        '# Alpha SDK\n\n## 1. Project Description\n\nAlpha does real things for developers.\n',
      'requirements.txt': '',
      'tests/test_alpha.py': 'def test_ok():\n    assert True\n',
    });
    // Escaped-JSON manifest, as some committed apps actually have.
    writeDiskApp(applicationsDir, 'beta-tool', {
      'vyntrix.meta.json':
        '{\\"createdBy\\":\\"VYNTHERYX AI\\",\\"language\\":\\"python\\",\\"name\\":\\"Beta Tool\\",\\"category\\":\\"Automation Platform\\"}',
      'README.md': '# Beta Tool\n\nBeta automates a real workflow end to end.\n',
      'requirements.txt': '',
    });
    // No manifest: README heading + description are the truth.
    writeDiskApp(applicationsDir, 'gamma-web', {
      'README.md': '# Gamma Web\n\nGamma is a small web application with a server.\n',
      'server.mjs': 'export {};\n',
      'package.json': '{"name":"gamma-web"}\n',
    });
    // Not an app: no manifest, no README — must be skipped.
    fs.mkdirSync(path.join(applicationsDir, 'stray-folder'), { recursive: true });
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    delete process.env.RENDER_EXTERNAL_URL;
  });

  it('parses normal and escaped manifests', () => {
    assert.equal(parseAppManifest('{"name":"A"}').name, 'A');
    assert.equal(parseAppManifest('{\\"name\\":\\"B\\"}').name, 'B');
    assert.deepEqual(parseAppManifest('not json'), {});
  });

  it('scans only real on-disk applications with honest metadata', () => {
    const apps = scanDiskApplications(applicationsDir);
    assert.deepEqual(
      apps.map((a) => a.slug),
      ['alpha-sdk', 'beta-tool', 'gamma-web'],
    );
    const alpha = apps[0];
    assert.equal(alpha.name, 'Alpha SDK');
    assert.equal(alpha.language, 'python');
    assert.match(alpha.description, /Alpha does real things/);
    assert.equal(alpha.hasServerEntrypoint, false);
    assert.equal(apps[1].name, 'Beta Tool');
    assert.equal(apps[2].name, 'Gamma Web');
    assert.equal(apps[2].language, 'nodejs');
    assert.equal(apps[2].hasServerEntrypoint, true);
    assert.deepEqual(scanDiskApplications(path.join(tempRoot, 'missing')), []);
  });

  it('platform target exists only when env proves a hosted deployment', () => {
    assert.equal(platformDeploymentTarget('ws_1', {}), null);
    assert.equal(
      platformDeploymentTarget('ws_1', { RENDER_EXTERNAL_URL: 'not-a-url' }),
      null,
    );
    const target = platformDeploymentTarget('ws_1', {
      RENDER_EXTERNAL_URL: 'https://example.onrender.com/',
    });
    assert.equal(target?.provider, 'render');
    assert.equal(target?.status, 'deployed');
    assert.equal(target?.liveUrl, 'https://example.onrender.com');
    assert.match(target?.note ?? '', /RENDER_EXTERNAL_URL/);
  });

  it('empty DB self-heals: library, metrics and deployment show disk apps', async () => {
    delete process.env.RENDER_EXTERNAL_URL;
    const { app } = await buildApp({
      configOverrides: { dbPath: ':memory:', applicationsDir },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      const wsRes = await app.inject({ method: 'GET', url: '/api/v1/workspaces' });
      const wsId = wsRes.json().workspaces[0].id as string;

      const listRes = await app.inject({
        method: 'GET',
        url: `/api/v1/applications?workspaceId=${wsId}`,
      });
      assert.equal(listRes.statusCode, 200);
      const applications = listRes.json().applications;
      assert.equal(applications.length, 3);
      const alpha = applications.find(
        (a: { slug: string }) => a.slug === 'alpha-sdk',
      );
      assert.equal(alpha.name, 'Alpha SDK');
      // Honest: rehydrated, not re-verified.
      assert.equal(alpha.buildStatus, 'pending');
      assert.equal(alpha.testStatus, 'pending');
      assert.equal(alpha.deploymentStatus, 'not_deployed');
      assert.match(alpha.buildLog, /Rehydrated from applications\/alpha-sdk/);

      // Idempotent: a second read creates no duplicates.
      const again = await app.inject({
        method: 'GET',
        url: `/api/v1/applications?workspaceId=${wsId}`,
      });
      assert.equal(again.json().applications.length, 3);

      const metricsRes = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${wsId}/metrics`,
      });
      assert.equal(metricsRes.json().metrics.totalApplications, 3);

      // Deployment: no env proof -> no invented platform target; apps
      // listed with honest deployability reasons.
      const depRes = await app.inject({
        method: 'GET',
        url: `/api/v1/deployment/overview?workspaceId=${wsId}`,
      });
      const dep = depRes.json();
      assert.equal(dep.targets.length, 0);
      assert.equal(dep.applications.length, 3);
      const alphaDep = dep.applications.find(
        (a: { slug: string }) => a.slug === 'alpha-sdk',
      );
      assert.equal(alphaDep.deployable, false);
      assert.match(alphaDep.reason, /No server\.mjs entrypoint/);
      const gammaDep = dep.applications.find(
        (a: { slug: string }) => a.slug === 'gamma-web',
      );
      assert.equal(gammaDep.deployable, false);
      assert.match(gammaDep.reason, /build=pending/);

      // On Render the env proves the live platform target.
      process.env.RENDER_EXTERNAL_URL = 'https://example.onrender.com';
      const depLive = await app.inject({
        method: 'GET',
        url: `/api/v1/deployment/overview?workspaceId=${wsId}`,
      });
      const live = depLive.json();
      assert.equal(live.targets.length, 1);
      assert.equal(live.targets[0].applicationId, 'vyntheryx-platform');
      assert.equal(live.targets[0].status, 'deployed');
      assert.equal(
        live.providers.find(
          (p: { provider: string }) => p.provider === 'render',
        ).configured,
        true,
      );
      delete process.env.RENDER_EXTERNAL_URL;

      // Operator delete sticks: tombstone blocks resurrection on read.
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/applications/${alpha.id}`,
      });
      assert.equal(delRes.json().deleted, true);
      const afterDelete = await app.inject({
        method: 'GET',
        url: `/api/v1/applications?workspaceId=${wsId}`,
      });
      assert.equal(afterDelete.json().applications.length, 2);
      assert.equal(
        afterDelete
          .json()
          .applications.some((a: { slug: string }) => a.slug === 'alpha-sdk'),
        false,
      );
    } finally {
      await app.close();
    }
  });
});
