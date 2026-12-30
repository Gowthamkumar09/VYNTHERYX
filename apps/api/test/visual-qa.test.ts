import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkIssueClosureGuardrails,
  checkPatchGuardrails,
} from '../src/engine/patch-guardrails.js';
import {
  auditWebPatch,
  auditWebSource,
  type VisualQaFile,
} from '../src/engine/visual-qa.js';
import { readWebSourceFiles } from '../src/engine/daily-engineering.js';

// Regression suite for bot commit da61a3d (2026-12-27): the "luxury
// redesign" replaced the app shell with a landing page wired to fake
// /api/missions endpoints, mock fallback data, a hardcoded mission id,
// an invisible/clipped gradient heading and a blank "Error:" — while
// typecheck and all tests passed. Visual QA must reject that shape.
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

const botLandingPage: VisualQaFile = {
  relativePath: 'apps/web/src/App.tsx',
  content: `
    import { useEffect, useState } from 'react';
    // Fallback mock data
    const MISSION_ID = 'e300a3c4-a9bc-4764-ad30-f90f41d43dce';
    export function App() {
      const [error, setError] = useState('');
      useEffect(() => {
        fetch('/api/missions').catch((err) => setError(\`Error: \${err.message || ''}\`));
      }, []);
      const execute = () => fetch(\`/api/missions/\${MISSION_ID}/execute\`, { method: 'POST' });
      return (
        <div className="w-screen">
          <h1 className="text-6xl leading-none bg-clip-text text-transparent">Mobile Perfect.</h1>
          <p>Active Missions</p>
          <button onClick={execute}>Execute Mission Control Trigger</button>
          <p>{error}</p>
        </div>
      );
    }
  `,
};

const websiteContext = {
  title: '[Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect',
  problem: 'Redesign the website, mobile perfect.',
  acceptanceCriteria: ['Web build passes; mobile screenshot checked, no overflow.'],
  category: 'feature',
};

describe('visual QA gate (da61a3d regression)', () => {
  it('audits the real web source tree clean', () => {
    const result = auditWebSource(readWebSourceFiles(repoRoot));
    assert.equal(result.ok, true, JSON.stringify(result.violations, null, 2));
    assert.ok(result.checkedFiles >= 20);
    assert.deepEqual(
      result.viewports.map((v) => v.name),
      ['mobile', 'tablet', 'desktop'],
    );
  });

  it('rejects the bot landing page that gutted the shell', () => {
    const result = auditWebPatch([botLandingPage]);
    assert.equal(result.ok, false);
    const rules = result.violations.map((v) => v.rule);
    for (const rule of [
      'visual-shell-gutted',
      'visual-fake-endpoint',
      'visual-mock-data',
      'visual-hardcoded-id',
      'visual-blank-error',
      'visual-invisible-heading',
      'visual-clipped-heading',
      'visual-mobile-overflow',
    ]) {
      assert.ok(rules.includes(rule), `expected ${rule}, got ${rules.join(',')}`);
    }
  });

  it('patch guardrails reject the bot patch before it is written', () => {
    const result = checkPatchGuardrails([botLandingPage], websiteContext);
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.rule === 'visual-shell-gutted'));
  });

  it('website issue cannot close on a gutted-shell commit', () => {
    const result = checkIssueClosureGuardrails(
      [botLandingPage],
      websiteContext,
    );
    assert.equal(result.ok, false);
  });

  it('rejects removing CSS safeguards or the mobile viewport', () => {
    const css = auditWebPatch([
      {
        relativePath: 'apps/web/src/index.css',
        content: 'body { background: #000; color: #fff; }',
      },
    ]);
    assert.equal(css.ok, false);
    assert.ok(
      css.violations.some((v) => v.rule === 'visual-css-safeguards-missing'),
    );
    const html = auditWebPatch([
      {
        relativePath: 'apps/web/index.html',
        content: '<html><head><title>VYNTHERYX</title></head><body><div id="root"></div></body></html>',
      },
    ]);
    assert.equal(html.ok, false);
    assert.ok(
      html.violations.some(
        (v) => v.rule === 'visual-mobile-viewport-missing',
      ),
    );
  });

  it('rejects fake operator controls in Mission Control / api client', () => {
    const page = auditWebPatch([
      {
        relativePath: 'apps/web/src/pages/MissionControlPage.tsx',
        content:
          'export function MissionControlPage() { return <button>Approve</button>; }',
      },
    ]);
    assert.equal(page.ok, false);
    assert.ok(
      page.violations.some((v) => v.rule === 'visual-operator-controls-fake'),
    );
    const client = auditWebPatch([
      {
        relativePath: 'apps/web/src/lib/api.ts',
        content: "export const api = { missions: () => fetch('/api/missions') };",
      },
    ]);
    assert.equal(client.ok, false);
    assert.ok(client.violations.some((v) => v.rule === 'visual-fake-endpoint'));
  });

  it('allows a real web patch that keeps shell, endpoints and safeguards', () => {
    const realApp = fs.readFileSync(
      path.join(repoRoot, 'apps/web/src/App.tsx'),
      'utf8',
    );
    const realCss = fs.readFileSync(
      path.join(repoRoot, 'apps/web/src/index.css'),
      'utf8',
    );
    const result = checkPatchGuardrails(
      [
        { relativePath: 'apps/web/src/App.tsx', content: realApp },
        { relativePath: 'apps/web/src/index.css', content: realCss },
      ],
      websiteContext,
    );
    assert.equal(result.ok, true, JSON.stringify(result.violations, null, 2));
  });

  it('rejects dead CSS that nothing imports or uses (0979e1e regression)', () => {
    // Bot shipped .vyntheryx-luxury in App.css as a #50 slice; main.tsx
    // imports only index.css and no element used the class, so the
    // site never changed while the patch scored 100/100.
    const dead = auditWebPatch([
      {
        relativePath: 'apps/web/src/App.css',
        content: '.vyntheryx-luxury { color: #fff; }',
      },
    ]);
    assert.equal(dead.ok, false);
    assert.ok(dead.violations.some((v) => v.rule === 'visual-dead-css'));
    const wired = auditWebPatch([
      {
        relativePath: 'apps/web/src/App.css',
        content: '.vyntheryx-luxury { color: #fff; }',
      },
      {
        relativePath: 'apps/web/src/components/Hero.tsx',
        content:
          "import '../App.css'; export const Hero = () => <section className=\"vyntheryx-luxury\" />;",
      },
    ]);
    assert.equal(
      wired.violations.some((v) => v.rule === 'visual-dead-css'),
      false,
      JSON.stringify(wired.violations),
    );
    const commentOnly = auditWebPatch([
      {
        relativePath: 'apps/web/src/App.css',
        content: '/* global styles live in index.css */',
      },
    ]);
    assert.equal(commentOnly.ok, true);
  });
});
