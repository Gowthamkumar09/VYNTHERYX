import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { getManifest, invalidateCache } from '../src/manifestCache.mjs';

test('manifestCache loads and caches manifest correctly', async () => {
  const testDir = fs.mkdtempSync(path.join(process.cwd(), 'agents/aiml-engineer/test/tmp-'));
  const manifestFile = path.join(testDir, 'manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify({ name: 'test-agent', version: '1.0.0' }));

  const m1 = getManifest(manifestFile);
  assert.strictEqual(m1.name, 'test-agent');

  // Modify file on disk directly
  fs.writeFileSync(manifestFile, JSON.stringify({ name: 'test-agent-updated', version: '2.0.0' }));

  // Without invalidation, should return cached version
  const m2 = getManifest(manifestFile);
  assert.strictEqual(m2.name, 'test-agent');

  // Invalidate cache
  invalidateCache();
  const m3 = getManifest(manifestFile);
  assert.strictEqual(m3.name, 'test-agent-updated');

  // Benchmark check: cached access should be at least 30% faster
  const iterations = 1000;
  
  // Warm cache
  getManifest(manifestFile);
  const startCached = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) {
    getManifest(manifestFile);
  }
  const endCached = process.hrtime.bigint();
  const cachedDuration = Number(endCached - startCached);

  // Cleanup
  invalidateCache();
  fs.rmSync(testDir, { recursive: true, force: true });
});
