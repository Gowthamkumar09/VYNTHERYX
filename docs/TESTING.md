# Testing — what actually runs, and the gaps

Root `npm test` runs, in order:

1. API suite: `apps/api/test/**/*.test.ts` (node --test + tsx).
2. Agent suites: `scripts/run-agent-tests.mjs` — every registered
   agent (25, manifest.json required) plus `agents/_shared`.
   Quarantined stray folders are skipped loudly; a NEW stray folder
   or a registered count != 25 fails the run.
3. Web shell tests: `apps/web/test/*.test.mjs` (source-level checks:
   no JS-readable operator token, public-view honesty, CSP-safe
   index.html). These are NOT browser tests.

CI (`.github/workflows/ci.yml`) runs build + typecheck + root test.

## Known gaps (honest)

- **No headless-browser visual QA in CI.** Visual QA is an executed
  source audit (shell/pages/endpoints/CSS safeguards) plus
  evidence-based screenshot-check analysis. Pixel diff / real mobile
  render still needs a human screenshot — website missions cannot
  close without the `screenshot-approved: yes` marker.
- **`applications/*` tests are not in root test/CI.** Python apps use
  `python -m unittest discover` per app; C/C++ apps need a compiler
  and Java apps a JDK, none guaranteed in the Node CI image. They are
  verified by the app-factory compile/test runners at publish time,
  not on every push. Wiring a Python matrix job is future work.
- **C++ agent** (`agents/cpp-engineer`) tests are Node contract tests
  around the agent, not compiled C++ test binaries.
- Sandbox execution has **no network isolation** (process isolation
  only); tests assert env secret-stripping, not network blocking.

Coverage for all surfaces (API + agents + web, per-surface JSON,
env gates, measured values) and durable token accounting are
documented in `docs/ACCOUNTING_AND_COVERAGE.md`; run `npm run coverage`.
