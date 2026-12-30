// Web shell tests executed by root `npm test` (node --test apps/web/test/).
// Source-level checks: the operator token must never return to
// JS-readable storage, and the public view must stay honest.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('operator token is not stored in localStorage/sessionStorage', () => {
  const api = read('src/lib/api.ts');
  assert.ok(!/localStorage\??\.setItem/.test(api), 'no localStorage token write');
  assert.ok(!/sessionStorage\??\.setItem\([^)]*token/i.test(api));
  assert.match(api, /\/api\/v1\/auth\/session/);
  assert.match(api, /credentials: 'same-origin'/);
});

test('app shell keeps public view + honest persisted empty state', () => {
  const app = read('src/App.tsx');
  assert.match(app, /Public read-only view/);
  assert.match(app, /httpOnly session cookie/);
  const cc = read('src/pages/CommandCenterPage.tsx');
  assert.match(cc, /Live counters reset when the free host restarts/);
  assert.match(cc, /hasConfiguredProvider/);
});

test('index.html has no inline script (strict CSP compatible)', () => {
  const html = read('index.html');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'inline script would break CSP');
});

test('futuristic hero keeps rotating ring + reduced motion', () => {
  const ring = read('src/components/RotatingRing.tsx');
  assert.match(ring, /VYNTHERYX ✳ INFINITE ENGINEERING/);
  assert.match(ring, /aria-hidden/);
  const css = read('src/index.css');
  assert.match(css, /@keyframes vy-spin/);
  assert.match(css, /prefers-reduced-motion[\s\S]*vy-ring-spin \{ animation: none/);
  const cc = read('src/pages/CommandCenterPage.tsx');
  assert.match(cc, /RotatingRing/);
  assert.match(cc, /Launch a mission/);
});

test('run-all agent tests cannot silently time out or swallow errors', () => {
  const api = read('src/lib/api.ts');
  // Verifying 25 agents spawns a test process per agent server-side; the
  // 30s default aborted on free hosting and the button silently reset.
  assert.match(api, /agents\/registry\/verify'[\s\S]{0,200}timeoutMs: 180_000/);
  const page = read('src/pages/WorkforceMissionsPage.tsx');
  assert.match(page, /catch \(err\) \{[\s\S]{0,400}setVerifyError/);
  assert.match(page, /Operator locked/);
  assert.match(page, /Agent test passed/);
  assert.match(page, /Agent test failed/);
  // A failed card must show why (the test output tail), not just a badge:
  // 24/25 with no reason is undiagnosable from the dashboard.
  assert.match(page, /verifyResults\[a\.name\.toLowerCase\(\)\]\.output/);
});

test('mission progress survives a page refresh', () => {
  // The run keeps executing server-side; refresh used to reload it as a
  // frozen snapshot with no live stream, so progress looked quit.
  const page = read('src/pages/WorkforceMissionsPage.tsx');
  assert.match(page, /subscribedRunIdRef/);
  assert.match(
    page,
    /isRunActive && subscribedRunIdRef\.current !== activeRunId[\s\S]{0,120}subscribeToRun\(activeRunId\)/,
  );
  // Polling fallback covers a dropped SSE stream while a run is active.
  assert.match(page, /getOrchestration\(activeRunId\)[\s\S]{0,400}5_000/);

  // Refresh returns to the same section instead of overview.
  const app = read('src/App.tsx');
  assert.match(app, /vyntheryx:section/);
  assert.match(app, /useState<NavSection>\(restoredSection\)/);
  assert.match(app, /sessionStorage\.setItem\(SECTION_STORAGE_KEY, section\)/);

  // Mission Control plan + Approve/Reject survive refresh, queue polls,
  // and a planned mission is restored from the server queue once.
  const mc = read('src/pages/MissionControlPage.tsx');
  assert.match(mc, /vyntheryx:mission-control-plan/);
  assert.match(mc, /restoredPlan/);
  assert.match(mc, /setInterval\(\(\) => void refreshMissions\(\), 10_000\)/);
  assert.match(mc, /m\.status === 'planned'/);
});
