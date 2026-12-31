# VYNTHERYX Top-12 Major Upgrades — honest status (31 Dec 2026)

Core contracts live in `apps/api/src/engine/top12.ts`, tested in
`apps/api/test/top12.test.ts`, surfaced in public `GET /api/v1/advanced/status`
(`top12.dashboard` + `top12.improvement`, real counters only) and operator-only
`POST /api/v1/advanced/top12/evaluate`. Percentages are engineering completeness,
not marketing: external/paid parts are named, never faked.

| # | System | Status | What exists | Honest limit |
|---|---|---|---|---|
| 1 | Advanced orchestrator | ~80% | DAG planner/executor (SSE, cancel, synthesis) + capability-scored stage plan (research→design→build→QA→ship) | Planner quality bound by free LLM quota |
| 2 | Secure sandbox | ~65% | Allowlist, shell:false, env stripped of secrets, heap/time/output caps, cwd confined | **Process isolation only; network NOT blocked.** Container needs paid/host change |
| 3 | Self-correction | ~75% | Repair retries in daily engine + bounded decision: cap, no-change stop, same-failure stop | Repair quality bound by model |
| 4 | Independent QA | ~85% | Evidence gate (diff/tests/typecheck/hashed artifact/GitHub commit/human screenshot) + QA verdict independent of debate | Visual QA is evidence/screenshot, not pixel diff |
| 5 | Long-term memory | ~75% | Repo/GitHub rehydration (reports, failure memory, missions), dedupe, consolidation + contradiction flags | Operator SQLite writes reset on free host; external DB/GitHub write-back pending |
| 6 | Collaboration | ~75% | DAG upstream context, debate/voting, structured handoff requiring evidence | Handoffs are records, not live agent chat |
| 7 | Autonomous DevOps | ~70% | CI build/typecheck/test, Render deploy, health/sweep, promote/rollback/hold decision | Rollback execution is host/owner action; duplicate-cron paste owner-only |
| 8 | Real-time dashboard | ~85% | Live workflow chart, SSE/polling, stale-heartbeat snapshot, persisted counters | Free host sleep can stale data; shown honestly |
| 9 | Model router | ~80% | Provider fallback, strict JSON, per-model cost estimates, scored routing + fallback order | Scores are configured estimates until measured per-model evals accumulate |
| 10 | Security engineer | ~85% | Security agent (strongest), SSRF/auth/secret fixes, scan report with block/revise/pass | No dependency-vuln DB/SBOM gate yet |
| 11 | Multi-project | ~65% | Workspaces, multi-repo report, project namespace keys + cross-project access guard | Full per-project agents/memory/permissions isolation is partial |
| 12 | Continuous improvement | ~80% | Benchmark 408/408, sweep history/trends, patch-attempt analytics, repeated-weak-agent focus | Needs accumulated runs; ML predictor untrained below 200 attempts |

## Core flow

Orchestrator plans → engineering agents build smallest slice → independent
QA/security gate demands evidence → deployment promotes only on health+CI+sweep
evidence, otherwise rollback/hold. Opinion never ships software.
