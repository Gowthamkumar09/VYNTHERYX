// Issue #48: dedicated tests for the single manifest validator.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateManifest } from '../validateManifest.mjs';
import { loadValidatedManifest } from '../loader.mjs';
import { confineToAgentDir, discoverAgentsWithErrors, QUARANTINED_FOLDERS } from '../../registry.mjs';

const valid = {
  slug: 'testing-agent', name: 'Testing Agent', role: 'Testing',
  version: '1.0.0', description: 'Tests things', entrypoint: 'src/agent.mjs',
};

test('valid manifest passes and is returned', () => {
  assert.equal(validateManifest({ ...valid }).slug, 'testing-agent');
});
test('missing required field throws', () => {
  const m = { ...valid }; delete m.entrypoint;
  assert.throws(() => validateManifest(m), /missing required property 'entrypoint'/);
});
test('wrong type throws', () => {
  assert.throws(() => validateManifest({ ...valid, version: 1 }), /must be a string/);
});
test('additionalProperties: unknown key throws', () => {
  assert.throws(() => validateManifest({ ...valid, surprise: true }), /additional property 'surprise'/);
});
test('entrypoint traversal throws', () => {
  assert.throws(() => validateManifest({ ...valid, entrypoint: '../evil.mjs' }), /inside the agent directory/);
  assert.throws(() => validateManifest({ ...valid, entrypoint: '/etc/passwd' }), /inside the agent directory/);
});
test('bad slug pattern throws', () => {
  assert.throws(() => validateManifest({ ...valid, slug: 'Bad Slug!' }), /must match/);
});
test('loader requires explicit agent dir and loads from it', () => {
  assert.throws(() => loadValidatedManifest(), /requires the agent directory/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-manifest-'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(valid));
  assert.equal(loadValidatedManifest(dir).slug, 'testing-agent');
  assert.equal(loadValidatedManifest(path.join(dir, 'manifest.json')).slug, 'testing-agent');
});
test('registry: 25 valid agents, strays quarantined, no swallowed errors', () => {
  const { agents, errors } = discoverAgentsWithErrors();
  assert.equal(agents.length, 25);
  assert.deepEqual(errors, []);
  assert.equal(QUARANTINED_FOLDERS.length, 8);
  for (const a of agents) assert.ok(!QUARANTINED_FOLDERS.includes(a.slug));
});
test('confineToAgentDir blocks traversal', () => {
  assert.throws(() => confineToAgentDir('/tmp/agent', '../../etc/passwd'), /escapes/);
});
