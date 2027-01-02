import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadManifest, clearManifestCache } from '../src/manifestCache.mjs';

test('#45 manifest cache invalidates when file mtime changes', async () => {
  clearManifestCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-'));
  const file = path.join(dir, 'manifest.json');
  const base = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...base, version: '1.0.0' }));
  assert.equal((await loadManifest(file)).version, '1.0.0');
  fs.writeFileSync(file, JSON.stringify({ ...base, version: '2.0.0' }));
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal((await loadManifest(file)).version, '2.0.0');
});
