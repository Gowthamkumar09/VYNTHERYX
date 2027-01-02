#!/usr/bin/env node
/**
 * Browserless smoke test (roadmap #112, bounded): Playwright would add a
 * browser download + CI weight this repo deliberately avoids, so this
 * script exercises the real HTTP surface end-to-end instead — shell
 * HTML + hashed asset, deep health, public read-only scout (proposals
 * stripped), pagination meta, operator 401 for anonymous writes, and
 * the login -> session cookie -> missions flow. It does NOT render
 * pixels; visual/mobile verification still needs a human screenshot.
 *
 * Usage:
 *   npm run build && npm run smoke            # boots dist locally
 *   SMOKE_BASE_URL=https://vyntheryx.onrender.com npm run smoke
 * Local mode uses a temp DB/reports dir and a throwaway operator token;
 * live mode never writes (login flow runs only when SMOKE_TOKEN is set
 * by the operator, and even then it only reads missions).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const liveBase = (process.env.SMOKE_BASE_URL || '').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 15_000);

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function get(base, urlPath, init = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    ...init,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML shell */ }
  return { status: res.status, headers: res.headers, text, json };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitHealthy(base, child) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`server exited early with code ${child.exitCode}`);
    }
    try {
      const res = await get(base, '/api/v1/health');
      if (res.status === 200) return res;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('server did not become healthy within 60s');
}

async function runChecks(base, { token, local }) {
  const health = await waitHealthy(base, null);
  check('deep health ok', health.json?.status === 'ok' && health.json?.checks?.database?.ok === true);
  check('request id header present', Boolean(health.headers.get('x-request-id')));

  const shell = await get(base, '/');
  check('shell HTML 200', shell.status === 200 && shell.text.includes('<div id="root">'));
  check('shell title + OG tags', /<title>VYNTHERYX/.test(shell.text) && shell.text.includes('property="og:title"'));
  const asset = shell.text.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  if (asset) {
    const assetRes = await get(base, asset);
    check('hashed JS asset serves', assetRes.status === 200 && assetRes.text.length > 1000, asset);
  } else {
    check('hashed JS asset serves', false, 'no /assets/*.js script tag in shell (build first?)');
  }

  const scout = await get(base, '/api/v1/advanced/scout?limit=2&offset=0');
  check(
    'public scout read-only, proposals stripped, paginated',
    scout.status === 200 &&
      Array.isArray(scout.json?.scout?.proposals) &&
      scout.json.scout.proposals.length === 0 &&
      scout.json?.pagination?.explicit === true &&
      (scout.json.scout.issues?.length ?? 99) <= 2,
    `total=${scout.json?.pagination?.total}`,
  );

  const missions = await get(base, '/api/v1/advanced/missions?limit=1');
  // Missions are operator-only when a token is configured: anonymous
  // must get 401 (auth preserved) or a paginated public list.
  check(
    'missions anonymous is 401 or paginated',
    missions.status === 401 ||
      (missions.status === 200 && missions.json?.pagination?.explicit === true),
    `status=${missions.status}`,
  );

  const anonWrite = await get(base, '/api/v1/advanced/missions/smoke-nonexistent/approve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ goal: 'smoke must not create this' }),
  });
  // Local mode always has a token configured, so anon write must 401.
  // Live mode: same expectation (operator auth preserved in production).
  check('anonymous mission write rejected', anonWrite.status === 401, `status=${anonWrite.status}`);

  if (token) {
    const login = await get(base, '/api/v1/auth/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const cookie = login.headers.get('set-cookie') ?? '';
    check(
      'operator login sets httpOnly session cookie',
      login.status === 200 && /httponly/i.test(cookie),
      `status=${login.status}`,
    );
    const authed = await get(base, '/api/v1/advanced/missions?limit=1', {
      headers: { cookie: cookie.split(';')[0] },
    });
    check(
      'session cookie reads missions (paginated)',
      authed.status === 200 && authed.json?.pagination?.explicit === true,
    );
    if (local) {
      const badLogin = await get(base, '/api/v1/auth/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'wrong-token-smoke' }),
      });
      check('wrong token rejected', badLogin.status === 401, `status=${badLogin.status}`);
    }
  } else {
    console.log('SKIP login flow (no SMOKE_TOKEN for live mode)');
  }
}

let child = null;
let tmpDir = null;
try {
  if (liveBase) {
    await runChecks(liveBase, { token: process.env.SMOKE_TOKEN || '', local: false });
  } else {
    const entry = path.join(root, 'apps/api/dist/index.js');
    if (!fs.existsSync(entry)) {
      console.error('smoke: apps/api/dist/index.js missing — run `npm run build` first');
      process.exit(1);
    }
    const port = await freePort();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyntheryx-smoke-'));
    const token = 'smoke-operator-token-throwaway';
    child = spawn(process.execPath, [entry], {
      cwd: root,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        VYNTHERYX_API_TOKEN: token,
        VYNTHERYX_DB_PATH: path.join(tmpDir, 'smoke.db'),
        VYNTHERYX_KEY_PATH: path.join(tmpDir, 'smoke.key'),
        VYNTHERYX_REPORTS_DIR: path.join(tmpDir, 'reports'),
        VYNTHERYX_SCHEDULER: '0',
        VYNTHERYX_STATE_VAULT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverLog = '';
    child.stdout.on('data', (d) => { serverLog += d; });
    child.stderr.on('data', (d) => { serverLog += d; });
    try {
      await runChecks(`http://127.0.0.1:${port}`, { token, local: true });
    } catch (err) {
      console.error(serverLog.slice(-4000));
      throw err;
    }
  }
} catch (err) {
  check('smoke run completed', false, err instanceof Error ? err.message : String(err));
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
}

const failed = checks.filter((c) => !c.ok);
console.log(`smoke: ${checks.length - failed.length}/${checks.length} checks passed${liveBase ? ` against ${liveBase}` : ' (local dist)'}`);
process.exit(failed.length > 0 ? 1 : 0);
