import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';

describe('audit fix-all regressions', () => {
  it('unknown API is 404 not 401, unknown page is real 404, clean URL serves its page', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<title>home</title>');
    fs.writeFileSync(path.join(dist, 'about.html'), '<title>about</title>');
    const { app } = await buildApp({
      configOverrides: { dbPath: ':memory:', apiToken: 'test-token', webDistDir: dist },
      masterKeyBuffer: crypto.randomBytes(32),
    });
    try {
      const unknownApi = await app.inject({ method: 'GET', url: '/api/v1/nonexistent-xyz' });
      assert.equal(unknownApi.statusCode, 404);
      const protectedRoute = await app.inject({ method: 'GET', url: '/api/v1/advanced/missions' });
      assert.equal(protectedRoute.statusCode, 401);
      const unknownPage = await app.inject({ method: 'GET', url: '/nonexistent-page-xyz' });
      assert.equal(unknownPage.statusCode, 404);
      const about = await app.inject({ method: 'GET', url: '/about' });
      assert.equal(about.statusCode, 200);
      assert.match(about.body, /about/);
    } finally {
      await app.close();
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

  it('issue listing paginates and package.jsons declare MIT', () => {
    const eco = fs.readFileSync(
      new URL('../src/engine/github-ecosystem.ts', import.meta.url), 'utf8');
    assert.match(eco, /per_page=100&page=/);
    for (const rel of ['../../../package.json', '../package.json',
      '../../web/package.json', '../../../packages/shared/package.json']) {
      const pkg = JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
      assert.equal(pkg.license, 'MIT', rel);
    }
  });
});
