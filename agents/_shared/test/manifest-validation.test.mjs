import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadManifest, validateManifest } from '../validate-manifest.mjs';

const AGENTS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('validateManifest accepts a valid manifest', () => {
  const valid = {
    slug: 'demo-agent',
    name: 'Demo Agent',
    role: 'Demo Role',
    version: '1.0.0',
    description: 'Validates manifest handling.',
    entrypoint: 'src/agent.mjs',
    capabilities: ['check'],
    temperature: 0.2,
  };
  assert.deepEqual(validateManifest(valid), valid);
});

test('validateManifest rejects missing required property name with exact message', () => {
  assert.throws(
    () =>
      validateManifest({
        slug: 'demo-agent',
        role: 'Demo Role',
        version: '1.0.0',
        description: 'Missing name.',
        entrypoint: 'src/agent.mjs',
      }),
    /Invalid manifest: missing required property 'name'/,
  );
});

test('validateManifest rejects wrong field types and out-of-range temperature', () => {
  assert.throws(
    () =>
      validateManifest({
        slug: 'demo-agent',
        name: 'Demo Agent',
        role: 'Demo Role',
        version: '1.0.0',
        description: 'Bad temperature.',
        entrypoint: 'src/agent.mjs',
        temperature: 5,
      }),
    /Invalid manifest: property 'temperature' must be <= 2/,
  );
  assert.throws(
    () =>
      validateManifest({
        slug: 'demo-agent',
        name: 123,
        role: 'Demo Role',
        version: '1.0.0',
        description: 'Bad name type.',
        entrypoint: 'src/agent.mjs',
      }),
    /Invalid manifest: property 'name' must be a string/,
  );
});

test('loadManifest rejects malformed JSON files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntrix-manifest-'));
  const badPath = path.join(tmpDir, 'manifest.json');
  fs.writeFileSync(badPath, '{not valid json', 'utf8');
  try {
    assert.throws(() => loadManifest(badPath), /Invalid manifest: malformed JSON/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('all repository agent manifests pass schema validation', () => {
  const dirs = fs
    .readdirSync(AGENTS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'));
  assert.ok(dirs.length > 0);
  for (const d of dirs) {
    const manifestPath = path.join(AGENTS_ROOT, d.name, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const m = loadManifest(manifestPath);
      assert.equal(typeof m.name, 'string');
    }
  }
});
