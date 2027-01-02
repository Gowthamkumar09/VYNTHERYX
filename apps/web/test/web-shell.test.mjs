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
  assert.ok(!/localStorage\??\.setItem\([^)]*token/i.test(api), 'no localStorage token write (boolean marker only)');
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

test('index.html has no executable inline script (strict CSP compatible)', () => {
  const html = read('index.html').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'executable inline script would break CSP');
});

test('orbit hero keeps proof card + reduced motion', () => {
  const ring = read('src/components/RotatingRing.tsx');
  assert.match(ring, /VYNTHERYX ✳ INFINITE ENGINEERING/);
  assert.match(ring, /aria-hidden/);
  const css = read('src/index.css');
  assert.match(css, /@keyframes vy-spin/);
  assert.match(css, /prefers-reduced-motion[\s\S]*vy-ring-spin \{ animation: none/);
  const hero = read('src/components/UserHero.tsx');
  assert.match(hero, /VYNTHERYX\./);
  assert.match(hero, /assets\/orb/);
  assert.match(hero, /See proof/);
  assert.match(hero, /No fake-done/);
  assert.match(hero, /\/api\/v1\/public\/login/);
  assert.match(hero, /\/api\/v1\/public\/register/);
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

test('live agent workflow chart is wired to real run + queue state', () => {
  const chart = read('src/components/WorkflowChart.tsx');
  // n8n-style canvas: dotted grid, ports, curved connectors, animated flow
  assert.match(chart, /vy-flow-canvas/);
  assert.match(chart, /vy-flow-line/);
  assert.match(chart, /dependsOn/);
  const css = read('src/index.css');
  assert.match(css, /@keyframes vy-flow-dash/);
  assert.match(css, /prefers-reduced-motion[\s\S]*vy-flow-line/);

  // Active Missions: nodes come from the real run tasks + dependsOn edges,
  // refreshed by the existing SSE stream and 5s polling fallback.
  const page = read('src/pages/WorkforceMissionsPage.tsx');
  assert.match(page, /WorkflowChart/);
  assert.match(page, /activeRun\.tasks\.map/);
  assert.match(page, /task\.dependsOn\.filter/);
  assert.match(page, /live=\{Boolean\(isRunActive\)\}/);
  // Empty Active Missions must point at the Mission Control chart instead
  // of looking like the queued mission vanished.
  assert.match(page, /Open Mission Control chart/);

  // Mission Control: queued stages stay honestly queued (never faked as
  // running) and the queue poll drives the chart.
  const mc = read('src/pages/MissionControlPage.tsx');
  assert.match(mc, /WorkflowChart/);
  assert.match(mc, /stageStatus/);
  assert.match(mc, /index < mission\.nextTaskIndex/);
  assert.match(mc, /mission\.status === 'queued'/);
});

test('slice D counters: 25-agent placeholder, sweep + mission history, persisted reports', () => {
  const wf = read('src/pages/WorkforceMissionsPage.tsx');
  assert.match(wf, /25-agent engineering organization/);
  assert.ok(!/12-agent/.test(wf), 'stale 12-agent placeholder must not return');
  // Per-agent counters fall back to labelled sweep history, not 0/0.
  assert.match(wf, /Sweep history \(\{sweep\.source\}\)/);
  assert.match(wf, /live DB counters reset on restart/);
  // Mission history includes the GitHub-rehydrated Mission Control queue.
  assert.match(wf, /rehydrated from GitHub \[Mission\]/);
  assert.match(wf, /Mission history is operator-only/);
  // One operator-only 401 must not blank the public workforce page.
  assert.match(wf, /listOrchestrations\(workspaceId\)\.catch/);

  const eco = read('src/pages/GithubEcosystemPage.tsx');
  assert.ok(!/12 standalone|Publish 12/.test(eco), 'stale 12-bot copy must not return');
  assert.match(eco, /persistedReports/);
  assert.match(eco, /reports\/daily\//);
  assert.match(eco, /25 modular agents in the monorepo/);

  const cc = read('src/pages/CommandCenterPage.tsx');
  assert.match(cc, /totalIssuesDiscovered/);
  assert.match(cc, /dailyReports\.slice\(0, 10\)/);
});

test('index.html carries OG/Twitter/canonical meta (roadmap #106)', () => {
  const html = read('index.html');
  assert.match(html, /property="og:title" content="VYNTHERYX/);
  assert.match(html, /property="og:url" content="https:\/\/vyntheryx\.onrender\.com\/"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /rel="canonical" href="https:\/\/vyntheryx\.onrender\.com\/"/);
});

test('app shell has keyboard skip link to main content (a11y #99)', () => {
  const app = read('src/App.tsx');
  assert.match(app, /href="#main-content"/);
  // Slice 5 i18n: label comes from the dictionary (en default).
  assert.match(app, /t\('skipToMain'\)/);
  assert.match(read('src/lib/i18n.ts'), /Skip to main content/);
  assert.match(app, /<main id="main-content" tabIndex=\{-1\}/);
  assert.match(app, /sr-only focus:not-sr-only/);
});

test('SEO detail: JSON-LD, crawlable content, robots, sitemap, llms and about page', () => {
  const html = read('index.html');
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /FAQPage/);
  assert.match(html, /Gowtham Kumar Pittu/);
  assert.match(html, /The 25 agents/);
  assert.match(html, /Honest limits/);
  assert.match(read('public/robots.txt'), /Sitemap: https:\/\/vyntheryx\.onrender\.com\/sitemap\.xml/);
  assert.match(read('public/sitemap.xml'), /about\.html/);
  assert.match(read('public/llms.txt'), /Evidence rule/);
  assert.match(read('public/about.html'), /Mechanical evidence gate/);
});

test('indexable SEO pages are linked in sitemap with GitHub button', () => {
  for (const page of ['agents.html','architecture.html','issue-scout.html','evidence-gate.html','faq.html','creator.html']) {
    assert.match(read(`public/${page}`), /View VYNTHERYX on GitHub/);
    assert.match(read('public/sitemap.xml'), new RegExp(page.replace('.', '\\.')));
  }
});

test('favicon set: ico/png/svg/apple/manifest icons for Google + browsers', () => {
  const html = read('index.html');
  assert.match(html, /rel="icon" href="\/favicon\.ico" sizes="16x16 32x32 48x48"/);
  assert.match(html, /favicon-48x48\.png/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png"/);
  assert.doesNotMatch(html, /apple-touch-icon" href="\/favicon\.svg"/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  const srcs = manifest.icons.map((i) => i.src);
  assert.ok(srcs.includes('/icon-192.png'));
  assert.ok(srcs.includes('/icon-512.png'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  assert.match(read('scripts/generate-icons.mjs'), /favicon\.ico/);
  assert.match(read('public/about.html'), /favicon\.ico/);
});

test('SEO identity: exact GitHub username Gowthamkumar09, expanded public pages', () => {
  for (const page of ['features.html','use-cases.html','limits.html']) {
    assert.match(read(`public/${page}`), /View VYNTHERYX on GitHub/);
    assert.match(read('public/sitemap.xml'), new RegExp(page.replace('.', '\\.')));
    assert.match(read('public/llms.txt'), new RegExp(page.replace('.', '\\.')));
  }
  for (const page of ['about.html','creator.html','faq.html','features.html']) {
    assert.match(read(`public/${page}`), /Gowthamkumar09/);
    assert.match(read(`public/${page}`), /not(?:<\/strong>)?[^<]*govthamkumar09/);
  }
  assert.match(read('public/llms.txt'), /Exact GitHub username: Gowthamkumar09/);
  assert.match(read('index.html'), /\/features\.html/);
  assert.match(read('index.html'), /\/use-cases\.html/);
  assert.match(read('index.html'), /\/limits\.html/);
});

test('site name signals consistently say VYNTHERYX, not the host', () => {
  const html = read('index.html');
  assert.match(html, /<title>VYNTHERYX —/);
  assert.match(html, /property="og:site_name" content="VYNTHERYX"/);
  assert.match(html, /name="application-name" content="VYNTHERYX"/);
  assert.match(html, /"@type":"WebSite"[^}]*"name":"VYNTHERYX","alternateName":\["Vyntheryx","vyntheryx\.onrender\.com"\]/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.name, 'VYNTHERYX');
  assert.equal(manifest.short_name, 'VYNTHERYX');
  for (const page of ['about','agents','architecture','creator','evidence-gate','faq','features','issue-scout','limits','use-cases']) {
    const p = read(`public/${page}.html`);
    assert.match(p, /property="og:site_name" content="VYNTHERYX"/, page);
    assert.match(p, /name="application-name" content="VYNTHERYX"/, page);
  }
});

test('hero options all work: no dead nav/auth buttons', () => {
  const hero = read('src/components/UserHero.tsx');
  // Platform/Agents open the live app; About/Insights/Contact real pages.
  assert.match(hero, /onPlatform/);
  assert.match(hero, /onAgents/);
  assert.match(hero, /About: "\/about\.html"/);
  assert.match(hero, /Insights: "\/features\.html"/);
  assert.match(hero, /Contact: "https:\/\/github\.com\/Gowthamkumar09\/VYNTHERYX"/);
  assert.match(hero, /href="\/evidence-gate\.html"[\s\S]{0,200}See proof/);
  // Login/register are real forms (Enter submits) redirecting to Platform.
  assert.match(hero, /<form onSubmit=/);
  assert.match(hero, /type="submit"/);
  const app = read('src/App.tsx');
  assert.match(app, /onPlatform=\{\(\) => setSection\('missions'\)\} onAgents=\{\(\) => setSection\('workforce'\)\}/);
  assert.doesNotMatch(app, /setTimeout\(\(\) => setSection\('overview'\)/);
});
