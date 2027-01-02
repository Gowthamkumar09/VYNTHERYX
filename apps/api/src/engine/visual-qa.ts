/**
 * Executed visual QA for the VYNTHERYX web app.
 *
 * Why this exists: bot commit da61a3d replaced the full app shell with a
 * standalone landing page wired to fake endpoints, mock data and a
 * hardcoded mission id, with an invisible/clipped heading and a blank
 * "Error:" — and every test passed. Typecheck + unit tests cannot see
 * that class of damage, and this repo has no headless browser in CI, so
 * visual QA here is a deterministic source audit that runs in the normal
 * test suite and in the daily engine before a website patch can ship or
 * close an issue. It checks the things that actually broke: shell/pages
 * still wired, real /api/v1 endpoints only, no mock/hardcoded data,
 * non-empty error text, heading/contrast/overflow CSS safeguards and
 * mobile viewport rules. Honest limit: it is static + runtime-source
 * analysis, not a screenshot pixel diff; a human screenshot check is
 * still the final word on aesthetics.
 */

export interface VisualQaFile {
  relativePath: string;
  content: string;
}

export interface VisualQaViolation {
  rule: string;
  path: string;
  message: string;
}

export interface VisualQaResult {
  ok: boolean;
  violations: VisualQaViolation[];
  checkedFiles: number;
  viewports: { name: string; width: number; height: number }[];
}

export const VISUAL_QA_VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
];

/** Pages that must stay wired into the app shell (da61a3d deleted them). */
const REQUIRED_SHELL_PAGES = [
  'CommandCenterPage',
  'GlobalIntelligencePage',
  'CognitiveEnginePage',
  'ThinkSpacePage',
  'AppFactoryLibraryPage',
  'WorkforceMissionsPage',
  'MissionControlPage',
  'ObservabilityPage',
  'GithubEcosystemPage',
  'OperationsCenterPage',
  'GrowthPublicityPage',
  'MemoryPage',
  'SettingsVaultPage',
];

const UUID_LITERAL =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;

function norm(rel: string): string {
  return rel.replace(/\\/g, '/');
}

function isWebSource(rel: string): boolean {
  return (
    rel.startsWith('apps/web/src/') || rel === 'apps/web/index.html'
  );
}

function violation(
  violations: VisualQaViolation[],
  rule: string,
  path: string,
  message: string,
): void {
  violations.push({ rule, path, message });
}

/** Per-file checks that apply to any web patch, however small. */
function auditWebFile(file: VisualQaFile, violations: VisualQaViolation[]): void {
  const rel = norm(file.relativePath);
  const content = file.content ?? '';
  if (!isWebSource(rel)) return;

  // Fake endpoints: the real API lives under /api/v1/. da61a3d invented
  // /api/missions and /api/missions/:id/execute, which 404 forever.
  for (const m of content.matchAll(/['"`](\/api\/[^'"`\s]*)/g)) {
    if (!m[1].startsWith('/api/v1/')) {
      violation(
        violations,
        'visual-fake-endpoint',
        rel,
        `Web UI calls ${m[1]}, which is not a real endpoint. The API lives under /api/v1/ (see apps/web/src/lib/api.ts); use the typed api client instead of inventing routes.`,
      );
    }
  }

  // Mock/sample data presented as real missions/workspaces.
  if (
    /\b(mock|fallback mock|sample missions?|demo missions?|lorem ipsum|placeholder missions?)\b/i.test(
      content,
    )
  ) {
    violation(
      violations,
      'visual-mock-data',
      rel,
      'Web UI contains mock/sample data. Show the real API state (including an honest empty/locked state), never fabricated missions or workspaces.',
    );
  }

  // Hardcoded record ids (mission/workspace/provider) in the UI.
  if (UUID_LITERAL.test(content)) {
    violation(
      violations,
      'visual-hardcoded-id',
      rel,
      'Web UI hardcodes a UUID record id. Ids must come from the API response; a baked-in id breaks every other deployment and fakes a real record.',
    );
  }

  // Blank error text: `Error: ${err.message || res.statusText}` renders
  // "Error:" with nothing after it when both are empty (da61a3d).
  if (
    /Error:\s*\$\{[^}]*(\.message|statusText)[^}]*\}/.test(content) &&
    !/Error:\s*\$\{[^}]*(\|\||\?\?)\s*['"][^'"]+['"]/.test(content)
  ) {
    violation(
      violations,
      'visual-blank-error',
      rel,
      'Error message can render blank ("Error:" with no text). Always end the fallback chain with a real sentence, e.g. || \'Request failed. Please retry.\'.',
    );
  }
  if (
    /setError\(\s*[^)]*(\.message|statusText)\s*\)/.test(content) &&
    !/setError\([^)]*(\|\||\?\?)\s*['"]/.test(content)
  ) {
    violation(
      violations,
      'visual-blank-error',
      rel,
      'setError can receive an empty message. Provide a non-empty fallback sentence so the operator sees what failed.',
    );
  }

  // Invisible gradient headings: transparent text + clipped background
  // collides with the global luxury gradient override in index.css and
  // rendered the da61a3d heading near-invisible. Explicit light stops
  // are the only safe form.
  if (/bg-clip-text/.test(content) && /text-transparent/.test(content)) {
    const explicitLightStops =
      /from-(white|amber|yellow|orange|slate-100|slate-200|\[#(?:fff|f5|e8|d4|c9)[0-9a-f]{0,3}\])/i.test(
        content,
      );
    if (!explicitLightStops) {
      violation(
        violations,
        'visual-invisible-heading',
        rel,
        'Gradient-clipped transparent text without explicit light gradient stops renders invisible under the global luxury CSS. Use a solid high-contrast heading colour or explicit light from-/to- stops.',
      );
    }
  }
  if (
    /background-clip\s*:\s*text/.test(content) &&
    /color\s*:\s*transparent/.test(content) &&
    !/background(?:-image)?\s*:[^;]*linear-gradient\([^;]*#[0-9a-f]{3,8}/i.test(content)
  ) {
    violation(
      violations,
      'visual-invisible-heading',
      rel,
      'CSS background-clip:text with transparent colour and no explicit gradient stops can render invisible headings. Use a solid high-contrast colour.',
    );
  }

  // Same-class foreground/background collisions (white-on-white etc.).
  // Per class-list only: text-white in one element and bg-white in a
  // later element is not a collision.
  const classLists = content.match(/className=(?:"[^"]*"|\{`[^`]*`\})/g) ?? [];
  if (
    classLists.some((cls) =>
      /((?<!hover:)text-white[^"']*(?<!hover:)\bbg-white\b|(?<!hover:)\bbg-white\b[^"']*(?<!hover:)text-white|(?<!hover:)text-black[^"']*(?<!hover:)\bbg-black\b|(?<!hover:)\bbg-black\b[^"']*(?<!hover:)text-black|text-slate-9\d\d[^"']*bg-\[#0|bg-\[#0[^"']*text-slate-9\d\d)/.test(cls),
    )
  ) {
    violation(
      violations,
      'visual-low-contrast',
      rel,
      'Text colour collides with its background in the same class list (white-on-white / black-on-black / near-black on near-black). Pick a foreground with real contrast on the dark luxury surface.',
    );
  }

  // Fixed widths wider than a phone cause horizontal overflow. The
  // ThinkSpace canvas SVG is exempt: it lives inside a pan/zoom surface.
  for (const line of content.split('\n')) {
    if (/<svg|canvas/i.test(line)) continue;
    const fixed = line.match(
      /(?<![-\w])(?:min-)?w-\[(\d{3,})px\]|(?:^|[;{\s])(?:min-)?width\s*:\s*(\d{3,})px/,
    );
    const px = Number(fixed?.[1] ?? fixed?.[2] ?? 0);
    if (px >= 430 && !/max-w-full|max-width\s*:\s*100%|overflow-x-(auto|scroll)/.test(line)) {
      violation(
        violations,
        'visual-mobile-overflow',
        rel,
        `Fixed width ${px}px exceeds a 390px mobile viewport and will overflow horizontally. Use w-full/max-w-* with min-w-0, or wrap it in an overflow-x-auto container.`,
      );
      break;
    }
  }
  if (/\bw-screen\b|100vw/.test(content) && !/overflow-(x-)?(hidden|clip)/.test(content)) {
    violation(
      violations,
      'visual-mobile-overflow',
      rel,
      'w-screen/100vw without overflow-x hidden/clip overflows by the scrollbar width. Use w-full, or pair it with overflow-x-clip.',
    );
  }

  // Clipped headings: huge type with leading-none / negative top margin
  // inside overflow-hidden shells cuts ascenders/descenders.
  if (/<h[12][^>]*className="[^"]*(leading-none|-mt-)/.test(content)) {
    violation(
      violations,
      'visual-clipped-heading',
      rel,
      'Heading uses leading-none or a negative top margin, which clips tall glyphs in the app shell. Keep heading line-height >= 1.1 and no negative top margin.',
    );
  }
  if (/h1[^{]*\{[^}]*line-height\s*:\s*0\.\d+/.test(content)) {
    violation(
      violations,
      'visual-clipped-heading',
      rel,
      'CSS sets h1 line-height below 1, clipping the heading. Keep heading line-height >= 1.1.',
    );
  }
}

/** Shell integrity: a patch to these files must not gut the real app. */
function auditShellFile(file: VisualQaFile, violations: VisualQaViolation[]): void {
  const rel = norm(file.relativePath);
  const content = (file.content ?? '').replace(/\s*\.\s*/g, '.');

  if (rel === 'apps/web/src/App.tsx') {
    const missing = REQUIRED_SHELL_PAGES.filter((p) => !content.includes(p));
    const required = [
      'Sidebar',
      'ErrorBoundary',
      'mission_control',
      'observability',
      'api.health',
      'Public read-only',
      'Operator unlock',
    ];
    const missingMarkers = required.filter((m) => !content.includes(m));
    if (missing.length > 0 || missingMarkers.length > 0) {
      violation(
        violations,
        'visual-shell-gutted',
        rel,
        `App shell is missing wired pages/markers (${[...missing, ...missingMarkers].join(', ')}). A redesign must keep every page, the sidebar, Mission Control approval, Observability and the public read-only vs operator model; replacing the shell with a landing page is fake-done (da61a3d).`,
      );
    }
  }

  if (rel === 'apps/web/src/components/Sidebar.tsx') {
    for (const marker of ['mission_control', 'observability', 'Mission Control', 'Observability']) {
      if (!content.includes(marker)) {
        violation(
          violations,
          'visual-shell-gutted',
          rel,
          `Sidebar no longer exposes ${marker}. Navigation to Mission Control and Observability must stay reachable on desktop and mobile.`,
        );
      }
    }
  }

  if (rel === 'apps/web/src/pages/MissionControlPage.tsx') {
    const required = [
      'api.advancedStatus',
      'api.missions',
      'api.missionPlan',
      'api.missionApprove',
      'api.missionAction',
      'Approve &amp; Queue',
      'isAuthError',
    ];
    const missing = required.filter((m) => !content.includes(m));
    if (missing.length > 0) {
      violation(
        violations,
        'visual-operator-controls-fake',
        rel,
        `Mission Control lost real operator controls (${missing.join(', ')}). Plan/Approve/Reject/Cancel/Retry must call the real /api/v1/advanced API and show the locked state on 401.`,
      );
    }
  }

  if (rel === 'apps/web/src/lib/api.ts') {
    const required = [
      '/api/v1/health',
      '/api/v1/advanced/status',
      '/api/v1/advanced/mission/plan',
      '/api/v1/advanced/missions',
      // Operator auth is an httpOnly cookie session now (token never in
      // JS storage); the client must exchange it and send credentials.
      '/api/v1/auth/session',
      "credentials: 'same-origin'",
      'X-VYNTHERYX-Operator',
      'API request failed',
    ];
    const missing = required.filter((m) => !content.includes(m));
    if (missing.length > 0) {
      violation(
        violations,
        'visual-operator-controls-fake',
        rel,
        `API client lost real endpoints/auth/error fallback (${missing.join(', ')}). Operator controls must use the httpOnly cookie session (auth/session + same-origin credentials) and call /api/v1; bearer-token-in-JS is banned. Old check: send the bearer token to /api/v1 and always surface a non-empty error.`,
      );
    }
  }

  if (rel === 'apps/web/src/index.css') {
    const required: [RegExp, string][] = [
      [/overflow-x\s*:\s*(clip|hidden)/, 'overflow-x clip/hidden on html/body'],
      [/max-width\s*:\s*100%/, 'media max-width:100%'],
      [/h1[^{]*\{[^}]*line-height\s*:\s*1\.[1-9]/, 'heading line-height >= 1.1'],
      [/min-height\s*:\s*44px/, '44px minimum tap target'],
      [/@media\s*\(max-width:\s*768px\)/, 'mobile media query (max-width:768px)'],
      [/:focus-visible/, 'visible keyboard focus'],
    ];
    for (const [re, label] of required) {
      if (!re.test(content)) {
        violation(
          violations,
          'visual-css-safeguards-missing',
          rel,
          `index.css lost the visual QA safeguard: ${label}. Keep the safeguard block at the end of index.css; removing it reopens clipped headings, mobile overflow and tiny tap targets.`,
        );
      }
    }
  }

  if (rel === 'apps/web/index.html') {
    if (!/name="viewport"[^>]*width=device-width/.test(content)) {
      violation(
        violations,
        'visual-mobile-viewport-missing',
        rel,
        'index.html lost the mobile viewport meta (width=device-width). Without it phones render a zoomed-out desktop page.',
      );
    }
    if (!/id="root"/.test(content) || !/VYNTHERYX/.test(content)) {
      violation(
        violations,
        'visual-shell-gutted',
        rel,
        'index.html lost the #root mount or VYNTHERYX title. The real app shell must stay mounted.',
      );
    }
  }
}

/**
 * Dead CSS: bot 0979e1e (2026-12-30) shipped a .vyntheryx-luxury rule
 * in apps/web/src/App.css as a #50 redesign slice, but nothing imports
 * App.css (main.tsx imports only index.css) and no element uses the
 * class, so the website did not change at all while the patch scored
 * 100/100. A stylesheet with rules must be imported by a web source
 * file, and a non-global stylesheet's classes must be used somewhere
 * in the same patch/tree. Comment-only placeholders are fine.
 */
function auditDeadCss(
  files: VisualQaFile[],
  violations: VisualQaViolation[],
  wholeTree: boolean,
): void {
  const webFiles = files.filter((f) => isWebSource(norm(f.relativePath)));
  const nonCss = webFiles.filter(
    (f) => !norm(f.relativePath).endsWith('.css'),
  );
  for (const file of webFiles) {
    const rel = norm(file.relativePath);
    if (!rel.endsWith('.css')) continue;
    const content = (file.content ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    if (!content.includes('{')) continue;
    const base = rel.split('/').pop() ?? rel;
    const isGlobal = rel === 'apps/web/src/index.css';
    // In a patch, index.css is already imported by main.tsx in the
    // existing tree; in a whole-tree audit that import must be present.
    const imported = nonCss.some((f) => (f.content ?? '').includes(base));
    if (!imported && (wholeTree || !isGlobal)) {
      violation(
        violations,
        'visual-dead-css',
        rel,
        `${rel} contains CSS rules but no web source file imports ${base}, so it never reaches the browser and the website is unchanged. Import it from the component that uses it (and use its classes) in the same patch, or put global rules in apps/web/src/index.css.`,
      );
      continue;
    }
    if (!isGlobal) {
      const classes = [
        ...content.matchAll(/\.([A-Za-z_-][\w-]*)(?=[\s,:{.#\[]|$)/gm),
      ].map((m) => m[1]);
      const used = classes.some((c) =>
        nonCss.some((f) => (f.content ?? '').includes(c)),
      );
      if (classes.length > 0 && !used) {
        violation(
          violations,
          'visual-dead-css',
          rel,
          `${rel} defines classes (${[...new Set(classes)].join(', ')}) that no web source file uses, so the website is unchanged. Apply the class in the same patch or remove the dead rules.`,
        );
      }
    }
  }
}

/**
 * Audit a patch's web files before it is written. Only the files in the
 * patch are judged, but shell files carry their full content in a patch,
 * so gutting the shell is caught here.
 */
export function auditWebPatch(
  files: VisualQaFile[],
  wholeTree = false,
): VisualQaResult {
  const violations: VisualQaViolation[] = [];
  const webFiles = files.filter((f) => isWebSource(norm(f.relativePath)));
  for (const file of webFiles) {
    auditWebFile(file, violations);
    auditShellFile(file, violations);
  }
  auditDeadCss(files, violations, wholeTree);
  return {
    ok: violations.length === 0,
    violations,
    checkedFiles: webFiles.length,
    viewports: VISUAL_QA_VIEWPORTS,
  };
}

/**
 * Audit the whole web source tree (daily verification + executed test).
 * Cross-file checks: every required file present, shell complete, API
 * client real, CSS safeguards in place, no fake/mock/hardcoded data
 * anywhere in the UI.
 */
export function auditWebSource(files: VisualQaFile[]): VisualQaResult {
  const violations: VisualQaViolation[] = [];
  const byPath = new Map(files.map((f) => [norm(f.relativePath), f]));
  const requiredFiles = [
    'apps/web/index.html',
    'apps/web/src/App.tsx',
    'apps/web/src/main.tsx',
    'apps/web/src/index.css',
    'apps/web/src/lib/api.ts',
    'apps/web/src/components/Sidebar.tsx',
    'apps/web/src/pages/CommandCenterPage.tsx',
    'apps/web/src/pages/MissionControlPage.tsx',
    'apps/web/src/pages/ObservabilityPage.tsx',
  ];
  for (const rel of requiredFiles) {
    if (!byPath.has(rel)) {
      violation(
        violations,
        'visual-shell-gutted',
        rel,
        `Required web file ${rel} is missing from the source tree. The app shell, Mission Control and Observability must exist and stay wired.`,
      );
    }
  }
  const patch = auditWebPatch(files, true);
  violations.push(...patch.violations);

  const app = byPath.get('apps/web/src/App.tsx')?.content ?? '';
  if (app && !/min-w-0/.test(app)) {
    violation(
      violations,
      'visual-mobile-overflow',
      'apps/web/src/App.tsx',
      'App shell main column lost min-w-0, so wide content forces horizontal overflow on mobile instead of shrinking.',
    );
  }
  if (app && !/lg:hidden/.test(app)) {
    violation(
      violations,
      'visual-mobile-overflow',
      'apps/web/src/App.tsx',
      'App shell lost the mobile header (lg:hidden). Phones need the menu button to reach navigation.',
    );
  }
  return {
    ok: violations.length === 0,
    violations,
    checkedFiles: patch.checkedFiles,
    viewports: VISUAL_QA_VIEWPORTS,
  };
}

export function formatVisualQaViolations(result: VisualQaResult): string {
  return result.violations
    .map((v) => `[${v.rule}] ${v.path}: ${v.message}`)
    .join('; ');
}
