import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGithubPushArgs,
  buildGithubPushEnv,
  GITHUB_EXTRAHEADER_KEY,
} from '../src/engine/github-ecosystem.js';
import { assertGithubToken, redactSecrets } from '../src/security/validation.js';

const TOKEN = 'test-token-1234567890abcdef';

test('push args contain no credential; auth travels via env config', () => {
  const args = buildGithubPushArgs({ branch: 'main' });
  assert.ok(!args.join(' ').includes(TOKEN));
  assert.ok(!args.some((a) => a.includes('AUTHORIZATION')));
  const env = buildGithubPushEnv(TOKEN);
  assert.equal(env.GIT_CONFIG_COUNT, '2');
  assert.equal(env.GIT_CONFIG_KEY_0, GITHUB_EXTRAHEADER_KEY);
  assert.equal(env.GIT_CONFIG_VALUE_0, '');
  assert.equal(env.GIT_CONFIG_KEY_1, GITHUB_EXTRAHEADER_KEY);
  const basic = env.GIT_CONFIG_VALUE_1.replace('AUTHORIZATION: basic ', '');
  assert.equal(Buffer.from(basic, 'base64').toString(), `x-access-token:${TOKEN}`);
});

test('branch push tracks upstream; detached HEAD pushes HEAD:branch', () => {
  assert.deepEqual(buildGithubPushArgs({ branch: 'main' }).slice(-4), ['push', '-u', 'origin', 'main']);
  const detached = buildGithubPushArgs({ branch: 'main', isDetachedHead: true });
  assert.deepEqual(detached.slice(-3), ['push', 'origin', 'HEAD:main']);
});

test('malformed / injection tokens are rejected', () => {
  for (const bad of ['', 'short', 'token; rm -rf /', 'token $(whoami)', 'a b c d e f g h i j k']) {
    assert.throws(() => assertGithubToken(bad));
    assert.throws(() => buildGithubPushEnv(bad));
  }
  assert.equal(assertGithubToken(TOKEN), TOKEN);
});

test('push token and base64 form are redacted from errors', () => {
  const basic = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  const redacted = redactSecrets(`failed ${TOKEN} ${basic}`, [TOKEN]);
  assert.ok(!redacted.includes(TOKEN));
  assert.ok(!redacted.includes(basic));
});
