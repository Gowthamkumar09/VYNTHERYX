# Advanced Features (v1, 2026-12-26)

Ten advanced features, deterministic-first: they work with no AI keys,
use bounded inputs, never put secret values in reports, and stay
advisory — patch guardrails + executed tests still decide what ships.
Nothing here posts to GitHub or publishes a release by itself.

| # | Feature | Where it runs | Opt out |
|---|---------|---------------|---------|
| 1 | Agent debate + voting | Daily loop after Glimmer judge; `POST /api/v1/advanced/debate` | `VYNTHERYX_DEBATE=0` |
| 2 | Codebase memory / RAG | Daily prompt recall (failure memory + code chunks); `POST /api/v1/advanced/memory/search` | `VYNTHERYX_CODEBASE_MEMORY=0` |
| 3 | Self-healing CI | Daily repair retry diagnosis; `POST /api/v1/advanced/ci/diagnose` | `VYNTHERYX_SELF_HEALING_CI=0` |
| 4 | Auto test generation | Daily loop for brand-new API modules; `POST /api/v1/advanced/tests/generate` | `VYNTHERYX_AUTO_TESTS=0` |
| 5 | Security scanner | Daily loop before writing patch files; `POST /api/v1/advanced/security/scan` | `VYNTHERYX_SECURITY_SCANNER=0` |
| 6 | PR reviewer agent | `POST /api/v1/advanced/pr/review` (draft comment only) | `VYNTHERYX_PR_REVIEWER=0` |
| 7 | Mission control | Web page + plan/approve/queue APIs (`/api/v1/advanced/missions*`) | `VYNTHERYX_MISSION_CONTROL=0` |
| 8 | Multi-repo manager | `POST /api/v1/advanced/repos/health` | `VYNTHERYX_MULTI_REPO=0` |
| 9 | Smart provider router | Inside `ModelGateway.generate` fallback ordering | `VYNTHERYX_SMART_ROUTER=0` |
| 10 | Release manager | `POST /api/v1/advanced/release/draft` (draft only) | `VYNTHERYX_RELEASE_MANAGER=0` |

Master switch: `VYNTHERYX_ADVANCED=0` disables the pack.

## How each works

1. **Debate + voting** — weighted vote over core-agent verdicts
   (Security 1.6, Testing 1.4, Architect 1.2, Backend 1.0, Research
   0.8) plus Testing/Security deterministic votes and the Glimmer
   score. Security holds a veto: a security reject, critical finding,
   or guardrail failure can never be outvoted into "proceed". A debate
   reject on attempt 1 earns the existing repair retry. Honesty gates:
   with no LLM signal (agents unavailable, no judge) or judge < 50/100
   the decision is forced to "revise" — deterministic votes alone
   never manufacture a proceed or a score of 100.
2. **Codebase memory / RAG** — offline hashed embeddings (same 24-dim
   embedder as the ML predictor, no keys, no text leaves the machine)
   over bounded repo chunks, plus a failure memory
   (`reports/memory/failures.jsonl`, committed with the daily report)
   that recalls similar past failures into the patch prompt.
3. **Self-healing CI** — pattern diagnosis of failed logs (tests,
   typecheck, lockfile, provider limits, timeouts, secret scanning,
   permissions). Safe categories produce a queued fix task; secret /
   permission failures never auto-queue (rotate/grant is human work).
4. **Auto test generation** — contract tests for a module's exports,
   only in executed paths (`apps/api/test/*.test.ts`,
   `agents/*/test/*.test.mjs`). The daily loop auto-adds one for a
   brand-new API module that arrives without a test.
5. **Security scanner** — committed-secret patterns (Groq/OpenAI/
   GitHub/AWS/private key/hardcoded), unsafe patterns (eval, shell/SQL
   interpolation, TLS off, wildcard CORS), unpinned dependencies, plus
   the existing patch guardrails. Findings name pattern + file/line,
   never the value. A critical finding blocks the patch into repair.
6. **PR reviewer** — risk score from size, workflow files, missing
   executed tests and scanner findings, with a comment draft.
   `requiresApprovalToPost` is always true; a human posts it.
7. **Mission control** — goal → ordered tasks with agents, priorities,
   dependencies and acceptance criteria. The web page shows feature
   status publicly; planning needs the operator token (401 otherwise).
8. **Multi-repo manager** — health score per repo (staleness, open
   issues/PRs, LICENSE/README), archived separated, attention list
   worst-first.
9. **Smart provider router** — task complexity (low/medium/high) from
   title/category/prompt size reorders providers inside the existing
   free-first fallback; low tasks get a tight token cap. Explicit
   providerId and the circuit breaker always win.
10. **Release manager** — semver bump from conventional commits and
    grouped release-notes/CHANGELOG draft. Publishing needs operator
    approval; no tag/release is created automatically.

## Honest v1 limits

- Debate votes are deterministic + existing core-agent/judge signals;
  agents do not yet hold a multi-round LLM argument (that would burn
  free-tier quota — bounded calls win).
- Embeddings are hashed, not a hosted embedding model; recall is
  keyword-boosted and approximate.
- CI diagnosis is pattern-based; unknown logs return `unknown` with
  low confidence instead of guessing.
- Generated tests are contract tests (module loads, exports exist);
  behavioural assertions still come from acceptance criteria.
- PR review / multi-repo / release inputs come through the API; there
  is no new GitHub polling job and no workflow file change.

## Next-level pack (9 features, voice skipped)

Multi-round debate (`POST /advanced/debate/multi-round`; replayed
votes are deterministic unless the caller declares an LLM source),
sandbox plan (`POST /advanced/sandbox/plan`, plan-only — nothing
executes) and operator-only sandbox execution
(`POST /advanced/sandbox/run`, wired to `runSandboxed` in
`engine/next-level.ts` — allowlisted node/npm only, repo-confined
cwd/entrypoint, process isolation only, secrets stripped,
**no network isolation**, not a container/VM),
visual QA (`POST /advanced/visual-qa`; evidence-based pass — empty or
desktop-only checks fail, mobile + desktop screenshot evidence required —
plus the executed source audit in `engine/visual-qa.ts` that runs in the
test suite, patch guardrails, issue closure and daily website
verification: shell/pages wired, real `/api/v1` endpoints only, no
mock/hardcoded data, non-empty errors, heading/contrast/overflow CSS
safeguards, mobile viewport; honest limit: static+runtime source audit,
no headless-browser pixel diff in CI), dependency plan
(`POST /advanced/dependencies/plan`), issue triage draft
(`POST /advanced/triage`), observability (`GET /advanced/observability`,
operator-only, plus web page), fine-tune status
(`GET /advanced/fine-tune/status`, honest 200-row gate, not trained yet),
MCP plugins (`GET /advanced/plugins`, `POST /advanced/plugins/call` with
scopes), demo/social drafts (`POST /advanced/demo-social/draft`).
All routes operator-only except public feature status. Voice Mission
Control was explicitly skipped by the owner.


## Mission Control approval + execution queue

Plan a mission in the web UI, then **Approve & Queue** (operator token
required; public visitors get 401). Status flows
`planned -> approved -> queued -> running -> done/failed`, with
reject/cancel/retry. The daily engine claims queued missions before
discovery, runs stage tasks through guardrails, debate, security scan
and full tests, saves progress (`nextTaskIndex`) when only a slice fits
the daily budget, and commits `reports/missions/queue.json` +
`audit.jsonl` with the daily report. On Render free tier the disk is
ephemeral, so approval also bridges to a GitHub issue when a token is
configured; the daily issue-driven queue then executes it even after a
Render restart. Audit notes are redacted; no secret values are stored.
