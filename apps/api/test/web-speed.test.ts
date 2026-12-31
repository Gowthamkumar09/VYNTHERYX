import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp, cacheControlForStaticPath } from '../src/app.js';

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

describe('web speed: static cache policy', () => {
  it('hashed assets immutable, index revalidates, favicon one day', () => {
    assert.equal(
      cacheControlForStaticPath('/srv/dist/assets/index-AbC123.js'),
      'public, max-age=31536000, immutable',
    );
    assert.equal(cacheControlForStaticPath('/srv/dist/index.html'), 'no-cache');
    assert.equal(cacheControlForStaticPath('/'), 'no-cache');
    assert.equal(
      cacheControlForStaticPath('/srv/dist/favicon.svg'),
      'public, max-age=86400',
    );
    // Windows separators from fastify-static on the owner laptop.
    assert.equal(
      cacheControlForStaticPath('C:\\dist\\assets\\vendor-react-XyZ.js'),
      'public, max-age=31536000, immutable',
    );
  });

  it('serves dist with cache headers, SPA fallback no-cache, API 404 stays JSON', async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-dist-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<html>VYNTHERYX</html>');
    fs.writeFileSync(path.join(dist, 'assets', 'index-AbC123.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, 'favicon.svg'), '<svg/>');
    fs.writeFileSync(
      path.join(dist, 'sitemap.xml'),
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
    );
    fs.writeFileSync(path.join(dist, 'robots.txt'), 'User-agent: *\nAllow: /\n');
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        apiToken: 'speed-test-token',
        webDistDir: dist,
        scheduler: schedulerOff,
        envProviders: emptyProviders,
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      const asset = await app.inject({ method: 'GET', url: '/assets/index-AbC123.js' });
      assert.equal(asset.statusCode, 200);
      assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable');

      const index = await app.inject({ method: 'GET', url: '/' });
      assert.equal(index.statusCode, 200);
      assert.equal(index.headers['cache-control'], 'no-cache');

      const spa = await app.inject({ method: 'GET', url: '/mission-control' });
      assert.equal(spa.statusCode, 200);
      assert.match(spa.body, /VYNTHERYX/);
      assert.equal(spa.headers['cache-control'], 'no-cache');

      const favicon = await app.inject({ method: 'GET', url: '/favicon.svg' });
      assert.equal(favicon.headers['cache-control'], 'public, max-age=86400');

      // Googlebot sitemap/robots: 200, correct type, HEAD works, never SPA HTML.
      const sitemap = await app.inject({ method: 'GET', url: '/sitemap.xml' });
      assert.equal(sitemap.statusCode, 200);
      assert.match(String(sitemap.headers['content-type']), /^application\/xml/);
      assert.match(sitemap.body, /<urlset/);
      const sitemapHead = await app.inject({ method: 'HEAD', url: '/sitemap.xml' });
      assert.equal(sitemapHead.statusCode, 200);
      assert.match(String(sitemapHead.headers['content-type']), /^application\/xml/);
      assert.equal(sitemapHead.body, '');
      assert.equal(
        Number(sitemapHead.headers['content-length']),
        Buffer.byteLength(sitemap.body),
      );
      const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
      assert.equal(robots.statusCode, 200);
      assert.match(String(robots.headers['content-type']), /^text\/plain/);
      assert.match(robots.body, /Allow: \//);

      // Public read-only still open; sensitive API still locked; unknown API
      // route is JSON 404, never the SPA shell.
      assert.equal((await app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode, 200);
      assert.equal((await app.inject({ method: 'GET', url: '/api/v1/providers' })).statusCode, 401);
      const missing = await app.inject({
        method: 'GET',
        url: '/api/v1/nope',
        headers: { authorization: 'Bearer speed-test-token' },
      });
      assert.equal(missing.statusCode, 404);
      assert.match(missing.body, /API route not found/);
    } finally {
      await app.close();
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });
});
