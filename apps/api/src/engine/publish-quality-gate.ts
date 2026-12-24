/**
 * Publish quality gate (2026-12-22, owner's choice: best language per app).
 *
 * A generated app earns its own public repo only if ALL checks pass.
 * Otherwise it stays inside VYNTHERYX applications/ and the daily report
 * names the failed checks. This exists because aurorua-toolkit published
 * with an overstated README, an MIT claim with no LICENSE file, and no
 * runnable example — and because one builder publishing daily is still
 * ~30 repos/month if every app gets a repo unconditionally.
 *
 * Checks are language-agnostic (Python / Node.js / Java / C / C++):
 * test presence and assertion depth are detected by pattern, not by
 * assuming a Python layout.
 */

export interface QualityGateFile {
  path: string;
  content: string;
}

export interface QualityGateInput {
  slug: string;
  language?: string;
  files: QualityGateFile[];
  /** Every file in the app folder; publish set must cover all of them. */
  expectedFiles?: string[];
  buildStatus?: string;
  testStatus?: string;
}

export interface QualityGateResult {
  ok: boolean;
  failures: string[];
}

const TEST_PATH =
  /(^|\/)(tests?|__tests__)(\/|$)|(^|\/)test_[^/]+$|[^/]+\.test\.[^/]+$|TestRunner\.java$|test_main\.(c|cpp)$/i;

const ASSERTION =
  /\bassert\w*\s*\(|\bassert\s+\w|expect\s*\(|assertEquals|assertTrue|assertFalse|assertThrows|self\.assert\w+|assert\.equal|assert\.deepEqual|assert\.ok|assert\.match/g;

const TRIVIAL_ASSERTION =
  /assert\s+True\b|assertTrue\(\s*true\s*\)|assert\.ok\(\s*true\s*\)|assert\(\s*1\s*\)|expect\(\s*true\s*\)\.toBe\(\s*true\s*\)/g;

/** Grand claims that must be backed by code mentioning the same thing. */
const OVERSTATEMENT_TERMS = [
  'fine-tuning',
  'fine tuning',
  'perception module',
  'execution adapter',
  'data pipeline',
  'robot-data',
  'distributed',
  'real-time streaming',
  'machine learning model',
  'neural network',
  'blockchain',
  'kubernetes',
];

const HTTP_SERVER_CODE =
  /node:http|createServer|\.listen\s*\(|Flask|FastAPI|http\.server|HttpServer|express\s*\(/;

function isTestFile(path: string): boolean {
  return TEST_PATH.test(path) && !/__init__\.py$/.test(path);
}

function isSourceFile(path: string): boolean {
  return (
    /\.(py|mjs|cjs|js|ts|java|c|cpp|h|hpp)$/.test(path) &&
    !isTestFile(path)
  );
}

export function checkPublishQualityGate(
  input: QualityGateInput,
): QualityGateResult {
  const failures: string[] = [];
  const byPath = new Map(input.files.map((f) => [f.path, f.content]));
  const readme = byPath.get('README.md') ?? '';

  // 0. Verification must have actually passed.
  if (input.buildStatus && input.buildStatus !== 'passed') {
    failures.push(`build status is "${input.buildStatus}", not passed`);
  }
  if (input.testStatus && input.testStatus !== 'passed') {
    failures.push(`test status is "${input.testStatus}", not passed`);
  }

  // 1. Real, non-trivial tests.
  const testFiles = input.files.filter((f) => isTestFile(f.path));
  if (testFiles.length === 0) {
    failures.push('no test files in publish set');
  } else {
    const testText = testFiles.map((f) => f.content).join('\n');
    const assertions = (testText.match(ASSERTION) ?? []).length;
    const trivial = (testText.match(TRIVIAL_ASSERTION) ?? []).length;
    if (assertions - trivial < 3) {
      failures.push(
        `tests are trivial (${assertions} assertion(s), ${trivial} trivial); need at least 3 real assertions`,
      );
    }
  }

  // 2. README exists with clone + install + runnable example + test cmd.
  if (!readme) {
    failures.push('README.md missing from publish set');
  } else {
    if (!/git clone\s+\S+/.test(readme)) {
      failures.push('README has no git clone step');
    }
    if (
      !/(npm install|pip install|javac|make\b|python3? --version|node --version|no (external )?dependencies|zero external)/i.test(
        readme,
      )
    ) {
      failures.push('README has no install/setup step');
    }
    const exampleSection =
      readme.match(
        /##[^\n]*(usage|example)[\s\S]*?(?=\n##\s|\s*$)/i,
      )?.[0] ?? '';
    if (!exampleSection.includes('```')) {
      failures.push('README usage/example section has no runnable command block');
    }
    if (!/(expected output|sample output|output:)/i.test(readme)) {
      failures.push('README example has no sample/expected output');
    }
    if (
      !/(npm test|unittest|TestRunner|make test|node --test|pytest)/.test(
        readme,
      )
    ) {
      failures.push('README has no test command');
    }

    // 3. Directory structure lists every published file.
    const unlisted = input.files
      .map((f) => f.path)
      .filter((p) => !readme.includes(p));
    if (unlisted.length > 0) {
      failures.push(
        `README directory structure does not list: ${unlisted.join(', ')}`,
      );
    }

    // 4. Claims match code: no boilerplate env vars for non-HTTP apps,
    //    no grand terms the source never mentions.
    const sourceText = input.files
      .filter((f) => isSourceFile(f.path))
      .map((f) => f.content)
      .join('\n')
      .toLowerCase();
    if (/\bPORT\b/.test(readme) && !HTTP_SERVER_CODE.test(sourceText)) {
      failures.push(
        'README documents PORT/HOST but the code has no HTTP server (template boilerplate)',
      );
    }
    const readmeLower = readme.toLowerCase();
    for (const term of OVERSTATEMENT_TERMS) {
      if (readmeLower.includes(term) && !sourceText.includes(term)) {
        failures.push(
          `README claims "${term}" but no source file implements it`,
        );
      }
    }
  }

  // 5. LICENSE file present (required; README licence claim must be real).
  const hasLicense = [...byPath.keys()].some((p) =>
    /^(LICENSE|LICENCE)(\.(md|txt))?$/i.test(p),
  );
  if (!hasLicense) {
    failures.push('LICENSE file missing from publish set');
  }

  // 6. Every app file is in the publish set.
  if (input.expectedFiles) {
    const missing = input.expectedFiles.filter((p) => !byPath.has(p));
    if (missing.length > 0) {
      failures.push(
        `publish set is missing app file(s): ${missing.join(', ')}`,
      );
    }
  }

  return { ok: failures.length === 0, failures };
}

export function formatQualityGateFailures(
  result: QualityGateResult,
): string {
  return `quality-gate-held: ${result.failures.join('; ')}`;
}
