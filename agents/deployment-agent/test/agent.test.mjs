import test from 'node:test';
import assert from 'node:assert/strict';
import { auditDockerfile } from '../src/agent.mjs';

test('audits Dockerfile for EXPOSE and HEALTHCHECK', () => {
  const bad = auditDockerfile('FROM node:24-alpine\nCMD ["node", "index.js"]');
  assert.equal(bad.ready, false);
  const good = auditDockerfile('FROM node:24-alpine\nEXPOSE 4310\nHEALTHCHECK CMD true');
  assert.equal(good.ready, true);
});

test('non-root, pinned base and layer-cache order are reported', () => {
  const rootless = auditDockerfile('FROM node:24-alpine\nEXPOSE 4310\nHEALTHCHECK CMD true');
  assert.equal(rootless.ready, true);
  assert.equal(rootless.details.runsAsNonRoot, false);
  assert.ok(rootless.warnings.some((w) => w.includes('no USER')));
  assert.deepEqual(rootless.details.exposedPorts, [4310]);

  const hardened = auditDockerfile([
    'FROM node:24-alpine', 'WORKDIR /app', 'COPY package.json package-lock.json ./',
    'RUN npm ci --omit=dev', 'COPY src ./src', 'USER node', 'EXPOSE 8080',
    'HEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/health || exit 1',
    'CMD ["node", "index.js"]',
  ].join('\n'));
  assert.equal(hardened.ready, true);
  assert.deepEqual(hardened.warnings, []);
  assert.equal(hardened.details.finalUser, 'node');
  assert.equal(hardened.details.layerCache.manifestCopiedBeforeInstall, true);
  assert.equal(hardened.details.layerCache.broadCopyBeforeInstall, false);
});

test('literal secrets in ENV and explicit root are hard issues, values never echoed', () => {
  const res = auditDockerfile('FROM node:latest\nENV API_KEY=super-secret-value-123\nUSER root\nEXPOSE 99999\nHEALTHCHECK CMD true');
  assert.equal(res.ready, false);
  assert.deepEqual(res.details.secretEnvKeys, ['API_KEY']);
  assert.ok(!JSON.stringify(res).includes('super-secret-value-123'));
  assert.ok(res.issues.some((i) => i.includes('runs as root')));
  assert.ok(res.issues.some((i) => i.includes('not a valid port')));
  assert.ok(res.warnings.some((w) => w.includes('unpinned')));
});

test('broad copy before install busts the dependency layer cache', () => {
  const res = auditDockerfile('FROM node:24\nCOPY . .\nRUN npm install\nUSER node\nEXPOSE 80\nHEALTHCHECK CMD true');
  assert.equal(res.details.layerCache.broadCopyBeforeInstall, true);
  assert.ok(res.warnings.some((w) => w.includes('dependency layer')));
  assert.ok(res.warnings.some((w) => w.includes('npm ci')));
  assert.ok(res.warnings.some((w) => w.includes('privileged port')));
});
