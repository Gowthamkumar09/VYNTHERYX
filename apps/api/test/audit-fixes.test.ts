import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import {
  checkIssueClosureGuardrails,
  checkPatchGuardrails,
} from '../src/engine/patch-guardrails.js';
import { acquireRunLock, appendDailyReport } from '../src/engine/run-lock.js';
import { persistedStats } from '../src/engine/persisted-stats.js';
import { createMission, loadMissions } from '../src/engine/mission-queue.js';
import { parseAcceptanceCriteria } from '../src/engine/issue-driven.js';
import { planMission } from '../src/engine/advanced.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-audit-'));
const webCtx = {
  title: '[Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect',
  problem: 'luxury aesthetic website redesign',
  acceptanceCriteria: ['[ ] Mobile screenshot checked'],
  category: 'feature',
};
const webPatch = [
  { relativePath: 'apps/web/src/App.tsx', content: 'export const x = 1;\n' },
];

describe('audit fixes 2026-12-27', () => {
  it('website mission cannot close without human screenshot approval', () => {
    const blocked = checkIssueClosureGuardrails(webPatch, webCtx);
    assert.equal(blocked.ok, false);
    assert.ok(
      blocked.violations.some(
        (v) => v.rule === 'website-mission-no-screenshot-approval',
      ),
    );
    // Marker text in criteria is bot-authorable and must NOT count;
    // only verified-human boolean approval does.
    const planted = checkIssueClosureGuardrails(webPatch, {
      ...webCtx,
      acceptanceCriteria: ['[x] Screenshot checked', 'screenshot-approved: yes'],
    });
    assert.equal(
      planted.violations.some(
        (v) => v.rule === 'website-mission-no-screenshot-approval',
      ),
      true,
    );
    const approved = checkIssueClosureGuardrails(webPatch, {
      ...webCtx,
      humanScreenshotApproved: true,
    });
    assert.equal(
      approved.violations.some(
        (v) => v.rule === 'website-mission-no-screenshot-approval',
      ),
      false,
    );
  });

  it('destructive diff (deleting >60% of a file) is blocked', () => {
    const prev = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    const res = checkPatchGuardrails(
      [{ relativePath: 'apps/web/src/App.tsx', content: 'export const x=1;\n' }],
      { ...webCtx, previousFiles: { 'apps/web/src/App.tsx': prev } },
    );
    assert.ok(res.violations.some((v) => v.rule === 'destructive-diff'));
    const okRes = checkPatchGuardrails(
      [{ relativePath: 'apps/web/src/App.tsx', content: prev + '\n// tweak\n' }],
      { ...webCtx, previousFiles: { 'apps/web/src/App.tsx': prev } },
    );
    assert.equal(
      okRes.violations.some((v) => v.rule === 'destructive-diff'),
      false,
    );
  });

  it('run lock dedupes duplicate workflow triggers, stale lock steals', () => {
    const dir = tmp();
    const first = acquireRunLock(dir, 1_000_000);
    assert.ok(first);
    assert.equal(acquireRunLock(dir, 1_001_000), null);
    const stolen = acquireRunLock(dir, 1_000_000 + 36 * 60_000);
    assert.ok(stolen, 'stale lock can be stolen');
    stolen.release();
    const again = acquireRunLock(dir);
    assert.ok(again);
    again.release();
  });

  it('daily report appends per-run sections instead of overwriting', () => {
    const dir = tmp();
    const file = path.join(dir, '2026-12-27.md');
    appendDailyReport([file], '2026-12-27', 'schedule', 'run one counts', new Date('2026-12-27T01:00:00Z'));
    appendDailyReport([file], '2026-12-27', 'manual', 'run two counts', new Date('2026-12-27T02:00:00Z'));
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /run one counts/);
    assert.match(text, /run two counts/);
    assert.equal(text.match(/## Run /g)?.length, 2);
    assert.equal(text.match(/# VYNTHERYX Daily/g)?.length, 1);
  });

  it('persisted stats read committed history, not reset DB counters', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'reports', 'daily'), { recursive: true });
    fs.mkdirSync(path.join(root, 'reports', 'ml'), { recursive: true });
    fs.mkdirSync(path.join(root, 'applications', 'app-one'), { recursive: true });
    fs.writeFileSync(path.join(root, 'reports', 'daily', '2026-12-27.md'), 'x');
    fs.writeFileSync(path.join(root, 'reports', 'ml', 'patch-attempts.jsonl'), '{}\n{}\n');
    fs.writeFileSync(
      path.join(root, 'README.md'),
      '<!-- VYNTHERYX:GENERATED-REPOS:START -->\n| Repository | What it does | Created |\n| --- | --- | --- |\n| [a](https://github.com/Gowthamkumar09/a) | d | 2026-12-27 |\n<!-- VYNTHERYX:GENERATED-REPOS:END -->',
    );
    const s = persistedStats(root);
    assert.equal(s.dailyReportDays, 1);
    assert.equal(s.latestDailyReportDate, '2026-12-27');
    assert.equal(s.applicationsOnDisk, 1);
    assert.equal(s.generatedReposPublished, 1);
    assert.equal(s.mlAttemptsLogged, 2);
  });

  it('mission dedupe + concrete criteria for vague goals', () => {
    const dir = tmp();
    const a = createMission(dir, 'Find duplicate code and remove safely');
    const b = createMission(dir, 'find duplicate code and remove safely!');
    assert.equal(a.id, b.id);
    assert.equal(loadMissions(dir).length, 1);
    const plan = planMission('Improve Mission Control error messages');
    assert.ok(plan.tasks.some((t) => /error messages/i.test(t.title)));
    assert.ok(
      plan.tasks.every((t) => t.acceptanceCriteria.length >= 1),
    );
  });

  it('issue acceptance criteria parsed from body checkboxes', () => {
    const crit = parseAcceptanceCriteria(
      '## Acceptance Criteria\n- [ ] First thing\n- [x] Screenshot checked\n',
      50,
    );
    assert.deepEqual(crit, ['[ ] First thing', '[x] Screenshot checked']);
  });

  it('operator cookie session + CSP headers', async () => {
    const { app } = await buildApp({
      configOverrides: {
        dbPath: ':memory:',
        reportsDir: tmp(),
        apiToken: 'test-operator-token',
        envProviders: {
          groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
          groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
          openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
          ollamaBaseUrl: 'http://127.0.0.1:11434',
        },
      },
      masterKeyBuffer: crypto.randomBytes(32),
      disableScheduler: true,
    });
    try {
      const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
      assert.match(String(health.headers['content-security-policy']), /default-src 'self'/);
      assert.equal(health.headers['x-frame-options'], 'DENY');

      const bad = await app.inject({
        method: 'POST', url: '/api/v1/auth/session', payload: { token: 'wrong' },
      });
      assert.equal(bad.statusCode, 401);

      const good = await app.inject({
        method: 'POST', url: '/api/v1/auth/session',
        payload: { token: 'test-operator-token' },
      });
      assert.equal(good.statusCode, 200);
      const cookie = String(good.headers['set-cookie']);
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Strict/);

      // Cookie alone (no bearer) unlocks operator reads.
      const providers = await app.inject({
        method: 'GET', url: '/api/v1/providers',
        headers: { cookie: cookie.split(';')[0] },
      });
      assert.equal(providers.statusCode, 200);

      // Cookie write without CSRF header is rejected; with it, allowed.
      const writeNoHeader = await app.inject({
        method: 'POST', url: '/api/v1/advanced/mission/plan',
        headers: { cookie: cookie.split(';')[0] },
        payload: { goal: 'test goal' },
      });
      assert.equal(writeNoHeader.statusCode, 401);
      const writeOk = await app.inject({
        method: 'POST', url: '/api/v1/advanced/mission/plan',
        headers: {
          cookie: cookie.split(';')[0],
          'x-vyntheryx-operator': '1',
        },
        payload: { goal: 'test goal' },
      });
      assert.equal(writeOk.statusCode, 200);
    } finally {
      await app.close();
    }
  });
});
