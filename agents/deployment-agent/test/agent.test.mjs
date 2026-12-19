import test from 'node:test';
import assert from 'node:assert/strict';
import { auditDockerfile } from '../src/agent.mjs';

test('audits Dockerfile for EXPOSE and HEALTHCHECK', () => {
  const bad = auditDockerfile('FROM node:24-alpine\nCMD ["node", "index.js"]');
  assert.equal(bad.ready, false);
  const good = auditDockerfile('FROM node:24-alpine\nEXPOSE 4310\nHEALTHCHECK CMD true');
  assert.equal(good.ready, true);
});
