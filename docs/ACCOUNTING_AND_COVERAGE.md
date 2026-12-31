# Token accounting + coverage

## Durable token accounting

Every successful provider call through `ModelGateway.generate` /
`generateJson` (including provider-fallback and Gemini model-retry
successes) writes one row to `token_usage_events` (migration v7,
additive): workspace, provider id/name/type, model, agent, source,
tokens in/out, estimated cost, latency, timestamp. No prompt or
response text is stored.

- **Attribution:** callers may pass `workspaceId`, `agentId` and
  `source` in the generate options. Calls without attribution are
  still recorded (`agent_id='unattributed'`, `source='gateway'`,
  default workspace) so totals never under-count. Existing engine
  call sites do not pass attribution yet, so per-agent rows will
  read `unattributed` until they adopt it — the aggregation is real,
  the labels depend on callers.
- **Budget hard stop:** `assertTokenBudget` now reads used tokens
  from the durable table, so restarting the process does **not**
  reset the cap. An env limit (`VYNTHERYX_TOKEN_BUDGET_LIMIT`) is a
  host-wide cap checked against the global durable total; a
  workspace `tokenBudgetLimit` is checked against that workspace's
  durable total. Tokens from calls whose durable write failed are
  added from in-process telemetry, so a write failure can only make
  the check stricter, never permissive. If the durable store is
  unavailable entirely, accounting falls back to per-process
  telemetry and is labelled `accounting: 'per-process'` (otherwise
  `'durable-sqlite'`).
- **Exposure:** no new endpoint. The existing usage consumers
  (`GET /api/v1/providers/usage`, deployment overview) now also get
  `durable` totals, a per-agent `byAgent` aggregation (agent +
  source, calls, tokens, estimated cost, last call) and
  `durableWriteFailures` from `getUsageMetrics()`. Aggregates only —
  no prompts, responses or keys. Health's `checks.budget` reports
  the durable status.
- **Pricing is an estimate.** Costs come from the gateway's
  indicative per-model rate table; free tiers often cost $0 and
  providers change pricing. Every cost field is named
  `estimatedCostUsd`, rows carry `cost_is_estimate=1`, and metrics
  carry `pricing: 'estimate'` with an explicit note. Never present
  these figures as provider billing truth.
- **Limits:** failed provider calls record no row (their token usage
  is unknown; some providers may still bill partial usage). The
  table grows one row per call with no retention/pruning yet.
  `workspace_id` is not a cascading foreign key, so deleting a
  workspace does not erase spend history.

## Coverage: API + agents + web

`npm run coverage` measures all three surfaces and writes
`coverage/coverage-summary.json` plus per-surface
`coverage/<surface>.json` / `coverage/<surface>.lcov`
(`coverage/` is gitignored). Subsets: `npm run coverage:api`,
`coverage:agents`, `coverage:web`, or
`node scripts/coverage.mjs --surface=api,agents`.

Each suite runs under Node's built-in coverage with the lcov
reporter; records are merged per file by max hits, so the 25 agent
suites plus `_shared` combine into one agents figure instead of an
average of percentages. Percentages cover instrumented (loaded)
files; source files no test loads are listed as
`uninstrumentedFiles` in the JSON rather than silently counted.

Report-only by default. Any metric becomes a gate via env:
`COVERAGE_MIN_<API|AGENTS|WEB|OVERALL>_<LINES|BRANCHES|FUNCTIONS>`
(legacy `COVERAGE_MIN_LINES` still gates API lines). Invalid values
exit 2; a failed gate or failed suite exits 1.

### Measured 2026-12-31 (this clone, Node 24)

| Surface | Lines | Branches | Functions | Files instrumented | Tests |
| --- | --- | --- | --- | --- | --- |
| API (`apps/api/src`) | 85.62% (27364/31958) | 72.89% | 79.32% | 85/87 | 331 pass, 0 fail, 2 skipped |
| Agents (25 + `_shared`) | 86.38% (5446/6305) | 68.93% | 87.27% | 36/62 | 154 pass, 0 fail |
| Web (`apps/web/src`) | 0% (0 executed) | 0% | 0% | 0/27 | 8 pass, 0 fail |
| Overall (API+agents) | 85.75% (32810/38263) | 71.49% | 81.19% | 121 | — |

The 2 skipped API tests are the coverage script's own end-to-end
spawn tests, skipped while running under coverage to avoid nesting.
Uninstrumented API files are the two entrypoints
(`src/index.ts`, `src/cli-daily.ts`); uninstrumented agent files are
the 25 `src/cli.mjs` wrappers plus `ai-ml-engineer/src/manifestCache.mjs`
(never imported by a test in-process), which is why agents
instrument only 36/62 files despite the high line percentage.

### Suggested gate values (from the measurement above)

Gate a few points below measured so normal churn does not flap CI,
then ratchet up as coverage improves:

```bash
COVERAGE_MIN_API_LINES=83 \
COVERAGE_MIN_AGENTS_LINES=84 \
COVERAGE_MIN_OVERALL_LINES=83 \
COVERAGE_MIN_WEB_LINES=0 \
npm run coverage
```

Web gates at 0 for now: the web tests are source-level assertions
that execute no web source, so actual executed web coverage is 0%
(0 instrumented files). Node's vacuous "all files 100%" for an
empty instrumented set is discarded, never reported. Overall merges
API+agents only for the same reason. Raise the web gate once
component/browser tests execute web code.

Wiring any of this into CI is still an owner workflow paste; the
script itself is CI-safe (nonzero exit on suite or gate failure).
