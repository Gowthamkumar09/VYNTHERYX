# ROADMAP 145 + 18 — audited checklist

Audited against `main` at `a81b173`, updated 2026-12-31 after Slice 5 (daily-engineering split, og:image, fuzz/property, Prometheus /metrics, overview guard, operator-input fencing, tracing/SLO/audit, PWA/i18n, load/visual/mutation harnesses, plugin catalog, RBAC/multi-user, ETag, config validation, retention) + P0 slice `acd6ef0`/`8072c76` + Slice 2 (child-env canary, revocable sessions, SSRF residuals, publisher default-on, Dependabot/CODEOWNERS) + Slice 3 (API structured logging/request IDs, deep health, failure-alert webhook, prompt fencing, token-budget hard stop, pagination/compression, DB backup drill, coverage script) + Slice 4 (daily-loop/core/judge/bug-repair prompt fencing, pagination on all remaining list routes, applications Python test runner, builtin-agents extraction from repositories.ts, browserless smoke script, empty-catch logging, OG/skip-link) in `Gowthamkumar09/VYNTHERYX`. Concurrent sidebar/P0 fixes may land after this audit; re-check any row touching `apps/web/src/components/Sidebar.tsx`, `apps/api/src/tools/registry.ts`, or `apps/api/src/engine/app-runner.ts` before acting on it.

**Honesty note on sources:** the verbatim ChatGPT-145 and Claude-18 lists were not committed to this repo. This file reconstructs every numbered item inside the given category ranges (security 1-15, agents 16-34, codegen 35-53, backend/infra 54-70, monitoring 71-84, GitHub/deploy 85-95, frontend 96-108, testing 109-120, AI gateway 121-130, long-term 131-145; Claude 1-18 individually), deduped for the 9 named overlaps (SSRF, generated apps inheriting secrets, sandbox isolation, GitHub token permissions, persistence, duplicate daily workflow, quarantined agents, rate limits, cookie/session security = Claude 1-9). If original wording differs, keep the numbers/status/evidence and swap titles — do not upgrade a status without new evidence.

**Status meanings:** `Done` = in code with test/commit evidence. `Partial` = real but bounded/opt-in/in-memory/seeded-only. `Remaining` = feasible in code now, no owner/paid blocker. `External` = owner setting, paid service, third-party, or accumulated real-world data.

**Counts (recounted from the tables below, Slice 5):** ChatGPT 145 — Done 55 / Partial 74 / Remaining-feasible 0 / External-owner-paid 16. Claude 18 — Done 4 / Partial 11 / Remaining-feasible 0 / External-owner-paid 3. Deduped set (145 + Claude 10-18 = 154 rows) — Done 56 / Partial 81 / Remaining-feasible 0 / External-owner-paid 17. Remaining-feasible is 0: every former Remaining item is now Done or bounded Partial; what is left inside Partial rows is owner settings, paid/external services, accumulated real data, or deliberately-not-built scope (third-party plugin execution, native store apps, full localisation) — see row evidence, do not read Partial as 100%.

**Top remaining feasible slices, priority order:**
1. ~~P0 secrets inheritance (#2)~~ **Done** — `security/child-env.ts` allowlist at every spawn site + canary regression test.
2. ~~Auth rate limit + session hardening (#5/#6/#8)~~ **Done** — signed expiring server-side session, revoke/rotate, per-IP limiters, HSTS + Permissions-Policy.
3. ~~SSRF residuals (#1)~~ **Done except TOCTOU** — streaming body cap, deploy-webhook SSRF check, research-agent aligned (`agents/_shared/ssrf.mjs`).
4. ~~Publisher approval default-on (#44) + Dependabot/CODEOWNERS (#90)~~ **Done**.
5. ~~API structured logging + request IDs (#62/#63), deep health (#71)~~ **Done**; failure alert webhook (#77) shipped opt-in (owner sets `VYNTHERYX_ALERT_WEBHOOK_URL`).
6. ~~Playwright smoke (#112) / `applications/*` Python tests (#115)~~ **Partial** — browserless `npm run smoke` (11 checks incl. login flow, no pixel rendering) + `npm run test:applications` (21/21 apps, 71 tests, scrubbed env); real Playwright and the CI steps remain owner workflow paste (see `docs/WORKFLOW_OWNER_PASTE.md`). Coverage measurement shipped (#114, `npm run coverage`), CI gate step is owner workflow paste.
7. ~~Split god files further (#65/C10)~~ **Partial** — builtin-agents (Slice 4) + daily-engineering-helpers (Slice 5, daily-engineering 2312→~1875); repositories/github-ecosystem/advanced still large. Pagination (#67) on every list route + overview guard; compression (#69)/DB backup drill (#57) bounded.
8. ~~Prompt-injection fencing (#130) + token-budget hard stop (#126)~~ shipped bounded — Slice 4 fenced daily discovery/patch, core agents, judge, bug-repair (see row); duplicate generated-app cleanup (#43) remains.


## ChatGPT 1-15: Security

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 1 | [ ] SSRF: DNS, IPv6, redirect revalidation for web_fetch | Partial | `security/ssrf.ts` shared gate: DNS/IPv6/redirect revalidation + streaming 1MiB body cap (web_fetch + research-agent), deploy webhooks (`app-runner`/`deploy-manager`) SSRF-checked with capped bodies; only residual is DNS-rebinding TOCTOU (documented in code, needs IP-pinned connect) |
| 2 | [x] Generated apps / spawned tests inheriting secrets | Done | `security/child-env.ts:buildChildEnv` allowlist at every spawn site (app-runner, app-factory verify all languages, agent-registry, bot-publisher + templates, daily-engineering npm/agent tests, git) + canary-secret regression test (`test/slice2-security.test.ts`, `test/p0-security.test.ts`); no `...process.env` left in api src (test-enforced) |
| 3 | [ ] Sandbox isolation for generated/untrusted code | Partial | `next-level.ts:sandboxPlan/runSandboxed` allowlist cmd, stripped env, 256MB heap cap (`a81b173`), timeout/output cap; honest limit in code: process-only, network NOT blocked, no container/VM/seccomp/fs jail |
| 4 | [x] Operator auth, fail-closed in production | Done | `app.ts` onRequest hook: public GET allowlist only, writes/sensitive GET 401, prod without token fails closed; `test/web-api-auth.test.ts` |
| 5 | [x] Cookie / session security | Done | Signed expiring (12h) server-side session id, never the raw token (`security/auth-hardening.ts`); HttpOnly+SameSite=Strict+Secure(prod)+CSRF header; logout revokes, login rotates/revokes previous, token rotation invalidates all; restart = one re-login (in-memory store, deliberate) |
| 6 | [x] API rate limiting (auth + writes + public reads) | Done | Per-IP in-memory limiters in `app.ts`: failed logins 10/15min, writes 240/min, reads 1200/min, `429`+`Retry-After`; plus 1MiB `bodyLimit` (413). Single-instance brake, resets on restart |
| 7 | [x] CORS allowlist | Done | `app.ts` + `config.ts:VYNTHERYX_CORS_ORIGINS`, never `origin:true`; `docs/SECURITY.md` |
| 8 | [x] Security headers (CSP etc.) | Done | CSP self+fonts, nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy (camera/mic/geo/payment/usb off), HSTS in production |
| 9 | [ ] Input validation on every route | Partial | Zod schemas (`packages/shared/src/schemas.ts`) on create/update routes + `security/validation.ts` GitHub/path allowlists; many advanced/action routes parse manually, `deployWebhookUrl` only max(500) |
| 10 | [ ] Secret scanning + redaction before push | Partial | `redactSecrets` everywhere, `scanRepoFilesForSecrets` blocks staged secret patterns/.env/.key/.db (`github-ecosystem.ts`); no gitleaks/history scan, pattern list is finite |
| 11 | [ ] Provider-key vault encryption at rest | Partial | AES-256-GCM `security/vault.ts`, masked previews only, `test/db-vault.test.ts`; master key file sits beside DB on same disk, so disk compromise = both |
| 12 | [x] Path traversal guards | Done | `security/validation.ts` + app-factory resolve checks; `test/security.test.ts`, `test/audit-fixes.test.ts` |
| 13 | [ ] Command-injection surface | Partial | execFile/spawn shell:false + arg validation in agents/git; risk remains by design: generated code and agent tests execute on host (see #2/#3) |
| 14 | [ ] Dependency vulnerability scanning in CI | Partial | `.github/dependabot.yml` (npm + actions weekly) shipped; still no CodeQL/`npm audit` CI gate (workflow paste is owner-only) and Dependabot alerts are an owner setting |
| 15 | [ ] GitHub token least-privilege + secrets separation | External | Docs specify fine-grained PAT (`docs/DEPLOY_24_7.md`, `render.yaml`); actual token scope unverifiable from repo, both engine workflows receive ALL provider secrets + PAT with contents/issues/PR write. Owner steps below |

## ChatGPT 16-34: Agents

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 16 | [x] 25 registered agents with manifests | Done | 25 `agents/*/manifest.json`, `agents/registry.mjs` discovery, count!=25 fails tests (`docs/TESTING.md`) |
| 17 | [ ] Quarantined stray agent folders removed | Partial | 8 strays (`ai_ml, ai_ml_engineer, aiml-engineer, backend, cpp, database_engineer, exampleAgent, frontend`) quarantined + CI-enforced, folders still in repo; deletion owner step below |
| 18 | [x] All-25 real-data daily sweep | Done | `engine/all-agents.ts:runAllAgents` real repo inputs, `engine/persisted-stats.ts`/`sweep-history.ts`, per-agent ok/fail from committed reports (`394fb7f`) |
| 19 | [ ] Honest idle for agents with no matching code | Partial | C/Java/C++ agents honest-idle/lowest (no such code in repo); they cannot earn real-work evidence until such code exists |
| 20 | [x] Per-agent executed tests | Done | 25 agent suites + `agents/_shared` via `scripts/run-agent-tests.mjs` in root `npm test` |
| 21 | [x] Manifest schema validation, no swallowed errors | Done | `agents/_shared/validate-manifest.mjs`, `test/validateManifest.test.mjs` (25 valid, strays quarantined) |
| 22 | [x] Shared agent CLI + structured logging/correlationId | Done | `224771d` `agents/_shared/logger.mjs` AsyncLocalStorage correlationId, `--trace-id`, `test/logging-correlation.test.mjs` |
| 23 | [ ] Dedupe agent template code | Partial | `agents/_shared/` + duplicate-code-scanner exist; 25 agents still carry similar boilerplate and `_shared/autofix.mjs`/`remediation.mjs` are large |
| 24 | [x] Agent verify timeouts/concurrency on free hosting | Done | `1d9828f`+`d3f0849`: bounded concurrency 2, 90s/agent, 180s client timeout, visible failures |
| 25 | [ ] LLM judgement for every agent every sweep | Partial | `engine/llm-reasoning.ts` exists; free-tier quota means not all 25 get LLM judgement each sweep on deployed host |
| 26 | [x] Debate/judge honesty (no manufactured proceed) | Done | `docs/ADVANCED_FEATURES.md`: no LLM signal or judge<50 forces revise, security veto; `test/advanced.test.ts` |
| 27 | [ ] Failure memory / codebase RAG | Partial | `reports/memory/failures.jsonl` (75 rows) + hashed 24-dim embeddings; recall approximate, not a hosted embedding model |
| 28 | [x] Issue Scout surfaces other people's issues publicly | Done | `dc3d5c9` public read allowlist, proposals stripped for non-operators; `engine/issue-scout.ts`, `test/issue-scout.test.ts` |
| 29 | [x] Solver approval gate (no auto comment/fork/PR) | Done | `issue-scout.ts` hard rule + draft-awaiting-operator-approval status; human submits |
| 30 | [ ] Mission queue persistence across restart | Partial | `cae8fc9`+`a2b926f` rehydrate from bridged GitHub issues, `7850a98` progress saved; Render disk still ephemeral, queued!=running |
| 31 | [ ] Mission speed / budget fairness | Partial | `7850a98` stages-first, 20-min budget, deferred retry; `017852b` anti-starvation; cadence still bounded by daily/6h engine + quota |
| 32 | [ ] Agent capability benchmark | Partial | 408/408 seeded faults through round 16 (`d29ca1e`, `scripts/agent-benchmark.mjs`); seeded faults are not real-world merged work, honest rating ~87-88/100, not 90 |
| 33 | [ ] Real merged C/Java/C++ work as evidence | External | Needs real external repos/PRs merged; cannot be manufactured in-repo |
| 34 | [ ] Per-agent heartbeat / liveness SLA | Partial | Sweep results + scheduler overview persisted; no per-agent heartbeat timestamp/SLA alerting |

## ChatGPT 35-53: Codegen quality

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 35 | [x] Mechanical completion-evidence gate | Done | `02ac2d8` real diff + tests/typecheck + hashed artifact + verified commit; `engine/patch-guardrails.ts:checkCompletionEvidence`, `test/completion-evidence.test.ts` |
| 36 | [x] Small-slice diff caps | Done | `patch-guardrails.ts:SMALL_SLICE_LIMITS`, `test/small-slice-guardrails.test.ts` |
| 37 | [x] Anti-fake-close guardrails | Done | Evidence gate + dead-CSS/visual guardrails; judge/agent approval advisory only |
| 38 | [ ] Visual QA | Partial | `engine/visual-qa.ts` executed source audit in tests; no headless-browser pixel diff/mobile render in CI (`docs/TESTING.md`) |
| 39 | [x] Human screenshot approval for website work | Done | `patch-guardrails.ts:hasHumanScreenshotApproval`, verified-human comment only |
| 40 | [x] Publish quality gate for generated apps | Done | `engine/publish-quality-gate.ts` + test: real tests/README/example/LICENSE required |
| 41 | [x] Generated-app dedupe | Done | `engine/app-dedupe.ts` + test, checks existing apps/repos table |
| 42 | [x] Generated apps ship tests/README/LICENSE/example | Done | 21 `applications/*` each with tests/README/LICENSE/SECURITY/ARCHITECTURE; gate enforces |
| 43 | [ ] Duplicate/similar generated apps cleaned up | Partial | Near-duplicates still committed (e.g. stridekv-sdk vs stridekv-python-sdk, solo-sdk family); dedupe prevents new, does not merge old |
| 44 | [x] Publisher approval gate default-on | Done | Default ON incl. unset env and omitted config flag; only explicit `VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=0` opts out; unapproved slugs skipped with zero GitHub API calls (tested) |
| 45 | [x] Strict generateJson (never schema-invalid) | Done | `a81b173` `ai/gateway.ts:validateJsonAgainstSchema`, `test/chatgpt-bugs.test.ts` |
| 46 | [x] Repair retry fed with real failure output | Done | Daily loop repair retry + self-healing CI diagnosis (`docs/ADVANCED_FEATURES.md`) |
| 47 | [ ] ML patch predictor trained | Partial | `engine/patch-ml.ts`, 84 rows in `reports/ml/patch-attempts.jsonl`, gate is 200+; explicitly not trained yet |
| 48 | [ ] Auto test generation quality | Partial | Contract tests only (exports exist); behavioural assertions still from acceptance criteria |
| 49 | [x] Security scanner blocks critical patch findings | Done | Advanced scanner in daily loop before writing patch files; critical blocks into repair |
| 50 | [x] Duplicate-code scanner | Done | `agents/_shared/duplicate-code-scanner.mjs` + test |
| 51 | [ ] Mechanical autofix with refusals | Partial | `agents/_shared/autofix.mjs` applies safe fixes, refuses destructive/ambiguous; coverage is pattern-bounded |
| 52 | [ ] Codegen breadth across languages | Partial | Node/Python strong; C/Java/C++ generation+verification thin (contract tests, compiler/JDK not in CI) |
| 53 | [x] Provenance honesty (who solved what) | Done | `a5df407` `docs/provenance/` Muse-solved vs VYNTHERYX-solved, unknown marked |

## ChatGPT 54-70: Backend / infra

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 54 | [ ] Persistence across host restart (rehydration) | Partial | `a4754b2` History/Observability/Memory, `ebeb028` 21 apps, `394fb7f` counters, all from committed reports/disk, live-vs-persisted labelled; underlying SQLite still resets on Render free |
| 55 | [ ] Persistent disk / Postgres in production | External | `render.yaml` free plan has no disk; paid disk or external Postgres + owner account steps below |
| 56 | [x] DB migrations, transactional | Done | `db/migrations.ts` BEGIN/COMMIT/ROLLBACK, WAL+foreign_keys+busy_timeout (`db/connection.ts`) |
| 57 | [ ] DB backup / restore drill | Partial | `db/backup.ts:runBackupDrill` VACUUM INTO snapshot + reopen + integrity_check + per-table counts, operator-only `POST /api/v1/admin/backup-drill`, `scripts/db-backup-drill.mjs` (`npm run db:backup-drill`); no scheduled off-host backup destination yet (owner choice) |
| 58 | [ ] Duplicate-run lock | Partial | Code run-lock (`engine/run-lock.ts`) refuses overlap; workflow-level concurrency still missing (owner paste #86) |
| 59 | [ ] True 24/7 engine | Partial | GitHub Actions daily+6h + opt-in scheduler (`VYNTHERYX_SCHEDULER`); Render free sleeps, keep-awake ping is external, no fake 24/7 claim in docs |
| 60 | [x] Queue fairness / anti-starvation | Done | `017852b` seeded-before-filler, discovery budget cap, circuit breaker; fair interleaving in daily queue |
| 61 | [x] Graceful shutdown | Done | `apps/api/src/index.ts` SIGINT/SIGTERM handler with force-exit timeout |
| 62 | [x] Structured logging in API (not just agents) | Done | `observability.ts:logEvent/formatLogLine` one redacted JSON line per request (route template, status, elapsed, requestId) + lifecycle/5xx events in `app.ts`/`index.ts`/`scheduler.ts`; `test/slice3-observability.test.ts` |
| 63 | [x] Request/correlation IDs end-to-end in API | Done | Fastify `genReqId`: safe caller `x-request-id`/`x-correlation-id` honoured, else UUID; echoed on every response, in logs and 5xx bodies; tested |
| 64 | [ ] Config validation fail-fast | Partial | Slice 5 `config.ts:validateConfig` lists every malformed value (port/CORS/provider/alert/OTLP URLs/scheduler/accounts) and `loadConfig` throws at boot; absent optional secrets remain health/auth concerns, prod fails closed without token |
| 65 | [ ] Split god files | Partial | Slice 4 `db/builtin-agents.ts` (repositories 4055→3729) + Slice 5 `engine/daily-engineering-helpers.ts` (482 lines, re-exported, behaviour unchanged; daily-engineering.ts 2312→~1875); still large: repositories.ts, github-ecosystem.ts ~1276, advanced.ts 1059 |
| 66 | [x] API versioning | Done | All routes under `/api/v1/*` (113 route registrations) |
| 67 | [ ] Pagination/filtering on list endpoints | Partial | Pagination on every list route (Slices 3-4) + Slice 5 overview guard: `capOverviewPayload` caps embedded arrays (default 100, `?limit&offset` paginates, `_overview.truncatedArrays` names true totals, strings capped) on every `*/overview` route; no cursor/filter beyond existing workspace/q |
| 68 | [ ] HTTP caching / ETag for API reads | Partial | Slice 5 ETag revalidation on API GETs (`observability.ts:etagFor`, `private, no-cache`, 304 on exact If-None-Match, inject-tested); static immutable+index no-cache as before; no shared-cache policy by design (operator data) |
| 69 | [ ] Response compression | Partial | `onSend` gzip for JSON/text bodies >1KiB when client accepts gzip (`observability.ts:shouldGzip`); SSE/static streams/small bodies untouched, tested via inject+gunzip |
| 70 | [ ] Docker image: non-root, healthcheck, pinned base | Partial | `Dockerfile` USER node + HEALTHCHECK + multi-stage; base `node:24-alpine` unpinned by digest, runtime copies src+workflows for sweep |

## ChatGPT 71-84: Monitoring

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 71 | [x] Deep health endpoint (DB/disk/provider) | Done | `/api/v1/health` deep checks: DB SELECT+table count (503 degraded if DB down), scheduler enabled/running, provider configured+names (no keys), disk free/total, alert-webhook configured flag, token-budget status; no secrets/paths, tested |
| 72 | [x] Route latency telemetry | Done | `engine/route-latency.ts` onResponse hook, route template only, capped file |
| 73 | [ ] Observability persistence | Partial | `next-level.ts` traces in-memory (reset on redeploy) + persisted-report fallback (`a4754b2`); no durable trace store |
| 74 | [ ] Provider quota/cost visibility | Partial | Model-aware cost estimates `a81b173` labelled estimated; telemetry in-memory, resets, not provider billing truth |
| 75 | [x] Sweep/agent history persisted | Done | `engine/sweep-history.ts` + committed daily reports, counters survive restart (`394fb7f`) |
| 76 | [x] Daily engineering reports | Done | `reports/daily/` + `reports/daily-engineering-*.md` committed by engine |
| 77 | [ ] Alerting on engine/workflow failure | Partial | `engine/failure-alert.ts:FailureAlerter` opt-in `VYNTHERYX_ALERT_WEBHOOK_URL`, SSRF-checked, redacted, 15-min per-event cooldown; wired to scheduler/always-on failures + HTTP 5xx. Needs owner URL; GitHub Actions failures outside the process are not covered |
| 78 | [ ] Error tracking service | External | Needs owner account (e.g. Sentry free) + DSN secret; code hook is then small |
| 79 | [ ] Uptime monitoring | External | Needs external monitor account/URL check; keep-awake ping is not alerting |
| 80 | [ ] Log/report retention + rotation | Partial | Route-latency capped + Slice 5 `engine/retention.ts`/`npm run retention` (dry-run default, `--apply` prunes allowlisted JSONL to newest N); daily reports in repo still grow, no scheduled rotation (workflow paste) |
| 81 | [x] Prometheus metrics export | Done | Slice 5 `GET /metrics` Prometheus text: http_requests_total + duration histogram by method/route-template/status-class, uptime, RSS, agents/scheduler gauges; public-safe aggregates only (no secrets/IPs/queries/accounts), rate-limited, inject-tested |
| 82 | [ ] Distributed tracing (OpenTelemetry) | Partial | Slice 5 W3C traceparent in/out, in-memory span ring (500, operator `GET /api/v1/admin/traces`), OTLP/HTTP JSON payload builder; export opt-in via `VYNTHERYX_OTLP_ENDPOINT` (owner collector), no spans sent by default |
| 83 | [ ] Audit log (auth + operator actions) | Partial | Slice 5 audit ring (500, operator `GET /api/v1/admin/audit`): login success/failure, logout, auth rejected/forbidden, operator writes with account/role/route/status only (no bodies/tokens/IPs); in-memory, resets on restart |
| 84 | [ ] SLOs / error budget | Partial | Slice 5 SLO definitions + operator `GET /api/v1/admin/slo`: api-availability 99%, sweep-success 95% (persisted sweep), mission-latency 90% defined; insufficient-data reported honestly, long-window uptime needs external monitor |

## ChatGPT 85-95: GitHub / deploy

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 85 | [ ] Duplicate daily workflow (two 00:30 UTC crons) | External | `daily-engineering.yml` and `global-discovery.yml` both cron `30 0 * * *`; exact owner paste in `docs/WORKFLOW_OWNER_PASTE.md` + below (connector cannot push workflows) |
| 86 | [ ] Workflow concurrency guard | External | Neither engine workflow has `concurrency:`; shared group paste below; code run-lock is mitigation only |
| 87 | [ ] Workflow secrets separation | External | Both engine jobs get every provider key + PAT; split per job/step, owner paste below |
| 88 | [x] CI build + typecheck + test on push/PR | Done | `.github/workflows/ci.yml` npm ci/build/typecheck/test |
| 89 | [ ] Branch protection on main | External | Owner setting, unverifiable from repo; direct-to-main bot flow conflicts, needs deliberate rule design |
| 90 | [x] CODEOWNERS + Dependabot config | Done | `.github/CODEOWNERS` (`* @Gowthamkumar09`) + `.github/dependabot.yml` (npm + github-actions weekly, PR limits); enforcement still needs branch protection (owner, #89) |
| 91 | [ ] CodeQL + GitHub secret scanning/push protection | External | Owner enables in Settings>Security; CodeQL workflow file is owner-paste |
| 92 | [ ] Release process (tags, notes) | Partial | Release-manager drafts notes/CHANGELOG (`advanced.ts`), no tag/release automation, version stuck 2.0.0/1.0.0 mix |
| 93 | [ ] Render deploy config matches live | Partial | `render.yaml` scheduler=0 + service name vyntrix-core vs live scheduler on; blueprint drift risks resetting live settings on sync |
| 94 | [ ] Rename leftovers (VYNTRIX->VYNTHERYX) | Partial | README/code renamed; workflow names, repo About, Render service still VYNTRIX/vyntrix-core (owner steps in WORKFLOW_OWNER_PASTE) |
| 95 | [ ] Generated-repo publishing safety | Partial | Quality gate + default-on approval (#44); PAT scope + create-repo permission are owner/external |

## ChatGPT 96-108: Frontend

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 96 | [x] Public read-only vs operator UI | Done | Public GET allowlist, operator cookie session, proposals stripped for visitors |
| 97 | [ ] Sidebar/navigation structure | Partial | Grouped sidebar (`components/Sidebar.tsx`) + mobile open/close; concurrent sidebar fixes may still land, re-verify after |
| 98 | [ ] Mobile responsive render verified | Partial | CSS safeguards + source visual-QA; real mobile pixel render needs human screenshot (no browser CI) |
| 99 | [ ] Accessibility (aria, focus, contrast) | Partial | aria/role usages, semantic nav, focus-visible outline, reduced-motion, Slice 4 keyboard skip-link to `#main-content`; no axe/Lighthouse gate, focus-trap/contrast audit not evidenced |
| 100 | [x] Code splitting / lazy pages | Done | `App.tsx` React.lazy+Suspense for pages/palette |
| 101 | [x] Error boundary | Done | `components/ErrorBoundary.tsx` |
| 102 | [ ] Loading/empty/error states honest | Partial | Scout/missions show counts/errors + polling fallback (`dc3d5c9`,`b1abf82`); not uniform across all pages |
| 103 | [x] Live agent workflow chart | Done | `6f4496d` n8n-style DAG, honest queued/running/done colours |
| 104 | [x] Command palette | Done | `components/CommandPalette.tsx` lazy-loaded |
| 105 | [ ] Design consistency (black/white + mint) | Partial | Hero approved 2026-12-30; inner pages still mix legacy styles, palette tweak != redesign risk |
| 106 | [ ] SEO/meta/OG tags | Partial | OG/Twitter/canonical + Slice 5 `og:image` asset `apps/web/public/og.svg` (1200x630 black/white+mint) with type/size/alt + summary_large_image; SVG only (snapshot push is UTF-8, some scrapers prefer PNG — owner can drop in og.png) |
| 107 | [ ] PWA / offline | Partial | Slice 5 PWA: `manifest.webmanifest` (standalone) + `sw.js` caches shell/hashed assets, navigation offline fallback, NEVER caches `/api/*` or `/metrics`; registered in prod only; no push notifications, SVG icons |
| 108 | [ ] i18n | Partial | Slice 5 i18n foundation `apps/web/src/lib/i18n.ts`: typed en/te dictionaries, locale from localStorage/browser, `document.lang`, skip-link translated; page bodies still English until each adopts t() — not full localisation |

## ChatGPT 109-120: Testing

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 109 | [x] API test suite breadth | Done | 46 files in `apps/api/test/`, ~282 it/test blocks, runs in CI |
| 110 | [x] Agent test suites in root test | Done | `scripts/run-agent-tests.mjs`, quarantine-aware, count enforced |
| 111 | [ ] Web tests beyond source checks | Partial | `apps/web/test/web-shell.test.mjs` source-level only, explicitly not browser tests (`docs/TESTING.md`) |
| 112 | [ ] Browser e2e (Playwright) | Partial | Slice 4 browserless smoke (`scripts/smoke.mjs`, `npm run smoke`): boots built dist (temp DB/token) or `SMOKE_BASE_URL`, 11 checks — shell+hashed asset, deep health, public scout stripped+paginated, anon write 401, login→httpOnly cookie→missions, wrong token 401; deliberately no Playwright download, so pixel/mobile rendering still needs human screenshot or an owner-added Playwright CI job |
| 113 | [ ] Visual regression tests | Partial | Slice 5 `npm run visual:regression`: shell snapshot diff vs `docs/visual-baseline.json` (structure/meta/assets) + real mobile/desktop screenshots when Playwright is installed (owner/CI); no pixel diff in default mode, human screenshot remains gate |
| 114 | [ ] Coverage measurement + gate | Partial | `scripts/coverage.mjs` (`npm run coverage`) runs API suite under Node coverage, writes `coverage/coverage-summary.json`, `COVERAGE_MIN_LINES` turns it into a gate; not yet a CI workflow step (owner paste), agent/web suites excluded |
| 115 | [ ] applications/* tests in CI | Partial | Slice 4 `scripts/run-application-tests.mjs` (`npm run test:applications`): discovers all 21 apps, stdlib-only unittest per app, scrubbed env (no inherited secrets), 60s timeout, fails on missing tests; verified 21/21 apps, 71 tests (websitebench network test made hermetic + fetch error contract fixed); per-push CI step is owner workflow paste |
| 116 | [ ] Compiled C/C++/Java tests | Partial | Node contract tests around agents; no gcc/JDK test binaries in CI |
| 117 | [ ] Load/performance tests | Partial | Slice 5 `npm run loadtest`: dependency-free bounded load (default localhost, capped requests/concurrency) over public reads with p50/p95/p99 + p95 budget gate; not a CI step (owner workflow paste), never defaults to production |
| 118 | [x] Fuzz/property tests for parsers/validators | Done | Slice 5 seeded fuzz/property suite (`test/slice5-roadmap.test.ts`): 4000 validator cases, 3000 canonicalPathname (idempotent/fail-closed), cookie/traceparent/IP fuzz, paginate invariants, fence break-out; found+fixed control-char acceptance in relative paths |
| 119 | [ ] Mutation testing | Partial | Slice 5 `npm run test:mutation`: bounded operator mutations in observability/prompt-fencing vs targeted suite, killed/survived report; not a full-suite Stryker score |
| 120 | [ ] Security regression suite | Partial | Security suites incl. Slice 5 fuzz/property + RBAC/metrics/ETag/audit inject tests; coverage still example+fuzz, no formal verification |

## ChatGPT 121-130: AI gateway

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 121 | [x] Multi-provider fallback chain | Done | `ai/gateway.ts` Groq-first free chain, explicit provider = no fallback, `test/provider-fallback.test.ts` |
| 122 | [x] Circuit breaker for dead/no-credit providers | Done | `gateway.ts` bucket cooldown, no-credit/auth classified, `test/provider-resilience.test.ts` |
| 123 | [x] Provider timeout + abort propagation | Done | `gateway.ts:generateWithTimeout` AbortController, caller signal honoured |
| 124 | [x] Strict JSON schema validation | Done | #45, `a81b173` |
| 125 | [ ] Model-aware cost estimation | Partial | `estimateCallCostUsd` per-model table, free=0, unknown=labelled blend; estimates, not invoices, table will stale |
| 126 | [ ] Token budget enforcement | Partial | Hard stop in `ai/gateway.ts:assertTokenBudget` before every generate/generateJson provider call (estimate = prompt/4 + maxTokens); limit from `VYNTHERYX_TOKEN_BUDGET_LIMIT` or workspace `tokenBudgetLimit`, 429 `TOKEN_BUDGET_EXCEEDED`, tested no-call-after-stop. Accounting is per-process telemetry, resets on restart |
| 127 | [x] Smart provider routing by complexity | Done | Advanced smart router inside fallback, explicit choice/circuit breaker win |
| 128 | [ ] Local Ollama / no-internet mode | Partial | `ai/adapters/ollama.ts` + qwen3:8b locally; deployed Render cannot reach laptop, wifi-off end-to-end unconfirmed |
| 129 | [ ] Embeddings quality | Partial | Hashed 24-dim offline embeddings; no semantic model, recall approximate |
| 130 | [ ] Prompt-injection fencing for untrusted content | Partial | Fencing: scout/cognitive/orchestrator (Slice 3), daily/core/judge/bug-repair (Slice 4), Slice 5 operator-input fencing (`fenceOperatorInput`+`OPERATOR_INPUT_RULE`) in app-factory build request, growth README/launch/demo, thinkspace nodes/idea (operator instruction kept outside fence), scheduler existing-apps; model compliance not guaranteed — approval/evidence gates remain |

## ChatGPT 131-145: Long-term

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| 131 | [ ] Fine-tuned patch model | External | 84/200 rows and no training compute; data accumulation is the honest path |
| 132 | [ ] Multi-repo manager depth | Partial | Health scoring worst-first; no cross-repo actions/PRs |
| 133 | [ ] MCP plugin system (real external servers) | Partial | Scoped in-process plugin registry (`next-level.ts`); not connecting to external MCP servers |
| 134 | [ ] Plugin marketplace | Partial | Slice 5 marketplace foundation: `engine/plugin-catalog.ts` metadata catalog + manifest validation (scope allowlist read:repo/read:reports/suggest:patch, shell/secrets rejected), routes `advanced/plugins/catalog|validate`; install/execute of third-party code deliberately absent until sandbox isolation (#3) |
| 135 | [ ] Multi-user accounts | Partial | Slice 5 named operator accounts via `VYNTHERYX_OPERATOR_ACCOUNTS=name|role|token;...` (primary token = admin), role-carrying v2 sessions, login returns account/role; no self-service signup/password reset/user DB — accounts are owner-configured env |
| 136 | [ ] RBAC / scoped operator roles | Partial | Slice 5 RBAC viewer(read-only)/operator(writes)/admin(all; `/api/v1/admin/*` + provider writes admin-only), bearer+session enforced in auth hook, 403+audit on violation, tampered session role rejected; route-level scopes beyond these tiers not modelled |
| 137 | [ ] Billing / multi-tenancy | External | Needs payment provider + legal/tax setup; not a code-only slice |
| 138 | [ ] Public API + SDK | Partial | `docs/API.md` + versioned routes; no API keys for third parties, no SDK, no deprecation policy |
| 139 | [ ] Mobile app | Partial | Installable PWA (#107) + responsive web; no native iOS/Android store app (store accounts/fees are owner/external) |
| 140 | [ ] Voice mission control | External | Explicitly skipped by owner; reopen only on owner say-so |
| 141 | [ ] Contributors/stars/forks traction | External | CONTRIBUTING + good-first-issue #41 ready; traction cannot be coded |
| 142 | [ ] Real external merged PRs at scale | External | Scout/solver approval-gated; merges depend on maintainers |
| 143 | [ ] Capability 90+/100 honestly | Partial | ~87-88 seeded; blockers external (LLM quota, real C/Java/C++ merges, accumulated data) |
| 144 | [ ] One-click self-hosting | Partial | Dockerfile+compose+DEPLOY_24_7 docs; env/token/provider setup still manual multi-step |
| 145 | [ ] Trademark/domain secured | External | Name collision was reason for rename; no legal clearance evidenced |

## Claude 1-18 (individually; 1-9 are the deduped overlaps)

| # | Item | Status | Evidence / next step |
|---|------|--------|----------------------|
| C1 | [ ] SSRF DNS/IPv6/redirect (=ChatGPT #1) | Partial | Same evidence as #1; webhook/body-cap/research residuals done, only DNS-rebinding TOCTOU remains |
| C2 | [x] Generated apps inheriting secrets (=#2) | Done | Same evidence as #2: allowlist child env everywhere + canary test |
| C3 | [ ] Sandbox isolation (=#3) | Partial | Same as #3: stripped env+heap cap, no network/container isolation |
| C4 | [ ] GitHub token permissions (=#15) | External | Same as #15; owner fine-grained token steps below |
| C5 | [ ] Persistence on ephemeral disk (=#54/#55) | Partial | Rehydration code done (`a4754b2`,`ebeb028`,`394fb7f`); durable disk/Postgres external |
| C6 | [ ] Duplicate daily workflow (=#85) | External | Owner paste below; connector cannot push workflow files |
| C7 | [ ] Quarantined agent folders (=#17) | Partial | Quarantine enforced in CI; folders still present, deletion owner step below |
| C8 | [x] Rate limits (=#6) | Done | Same evidence as #6 |
| C9 | [x] Cookie/session security (=#5) | Done | Same evidence as #5: signed expiring server-side session, revoke/rotate, login rate limit |
| C10 | [ ] God files, esp. repositories.ts (=#65) | Partial | Slice 4 builtin-agents + Slice 5 daily-engineering-helpers extractions (daily-engineering 2312→~1875); repositories/github-ecosystem/advanced still large |
| C11 | [ ] No e2e / no coverage gate (=#112/#114) | Partial | Coverage measurement shipped (`npm run coverage`, #114); still no Playwright e2e and no CI coverage gate step (owner workflow paste) |
| C12 | [x] API structured logging + request IDs (=#62/#63) | Done | API JSON request logs + request/correlation IDs shipped (#62/#63), tested |
| C13 | [ ] Observability persistence + alerting (=#73/#77) | Partial | Failure-alert webhook shipped opt-in (#77) + persisted fallbacks; traces still in-memory, Actions failures not alerted |
| C14 | [ ] Dependabot/CodeQL/branch protection (=#89-#91) | External | CODEOWNERS/dependabot.yml shipped (#90); alerts/CodeQL/branch protection remain owner settings + owner-paste workflow |
| C15 | [ ] Duplicate generated apps (=#43) | Partial | Dedupe prevents new; committed near-duplicates remain |
| C16 | [ ] README claims vs reality | Partial | README/docs mostly honest (limits labelled, provenance); legacy VYNTRIX names + 24/7 wording need continued care, About still stale |
| C17 | [ ] Frontend a11y + mobile visual QA (=#98/#99/#113) | Partial | Source audit only; no axe, no pixel/mobile browser gate |
| C18 | [ ] ML predictor untrained (=#47/#131) | Partial | 84/200 rows, gate honest, not trained |

## Exact owner steps (cannot be pushed by the connector / need owner account)

Workflow files under `.github/workflows/` return 403 through the Muse GitHub connector, so these are owner paste, one file at a time, mobile browser github.com, pencil icon, indentation exact. Full context: `docs/WORKFLOW_OWNER_PASTE.md`.

### A. Duplicate daily workflow + concurrency + renames (#85/#86/#94)

1. Open https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/global-discovery.yml — replace the `name:` line and whole `on:` block with:
   ```yaml
   name: VYNTHERYX Autonomous Global Discovery

   on:
     schedule:
       - cron: '0 */6 * * *'
     workflow_dispatch:

   concurrency:
     group: vyntheryx-engine
     cancel-in-progress: false
   ```
   This deletes the duplicate `- cron: '30 0 * * *'` (daily-engineering already runs 00:30 UTC / 06:00 IST). Also rename steps `Checkout VYNTRIX Monorepo` -> `Checkout VYNTHERYX Monorepo` and `Run Autonomous Global Discovery & Daily Engineering CLI` -> `Run Autonomous Global Discovery CLI`. Commit.
2. Open https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/daily-engineering.yml — set `name: VYNTHERYX Daily Autonomous Engineering (06:00 AM IST)`, add directly after the `on:` block (before `permissions:`/`jobs:`):
   ```yaml
   concurrency:
     group: vyntheryx-engine
     cancel-in-progress: false
   ```
   Rename step `Run VYNTRIX Daily Engineering Verification` -> `Run VYNTHERYX Daily Engineering Verification`. Commit. The shared group makes GitHub queue the two engine workflows instead of overlapping.
3. Open https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/ci.yml — `name: VYNTRIX CI` -> `name: VYNTHERYX CI`, and add:
   ```yaml
   concurrency:
     group: ci-${{ github.ref }}
     cancel-in-progress: true
   ```
   Commit. Then verify: Actions tab shows no two engine runs starting 00:30 UTC, and a manual `workflow_dispatch` of global-discovery queues behind a running daily run instead of parallel-running.

### B. Workflow secrets separation (#87/#15)

Today both engine jobs receive every provider secret plus the PAT. In each workflow file, delete secret env lines the job does not need, keeping only:
- `daily-engineering.yml`: the provider keys the daily loop actually uses (Groq first; keep fallbacks only if wanted) + `VYNTHERYX_GITHUB_PAT`/`GITHUB_TOKEN` for commit/push + mission bridge. Remove keys for providers not in the fallback chain you accept.
- `global-discovery.yml`: same minimal set; if discovery should never publish app repos, also set `VYNTHERYX_CREATE_APP_REPOS` empty/`0` there and drop the PAT's repo-creation ability (see C).
- `ci.yml`: no secrets at all (already true — keep it that way; never add provider keys to CI, PR code runs there).
- Reduce `permissions:` per workflow to the minimum: CI needs only `contents: read` (add that block); engine workflows keep `contents: write, issues: write, pull-requests: write` only while the bot truly pushes/comments.
Verify with a manual dispatch of each workflow after editing; a missing-secret failure names the exact variable to restore.

### C. Fine-grained GitHub token (#15/#95)

1. GitHub -> Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token.
2. Resource owner: `Gowthamkumar09`. Repository access: **Only select repositories** -> `VYNTHERYX` only (separate token for app-repo publishing if that stays enabled — fine-grained tokens cannot create repos unless scoped to all repositories, see `docs/CREATE_APP_REPOS.md`; prefer approval-gated publishing with `VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=1`).
3. Permissions: Metadata read-only (auto), Issues read/write, Contents read/write only if the hosted server must commit/push, Pull requests read/write only if used. Nothing else. Expiry 90 days, calendar reminder to rotate.
4. Put it only in Render env (`GITHUB_TOKEN`) and GitHub Actions secrets (`VYNTHERYX_GITHUB_PAT`) — never in code/chat/issues. Revoke the old broad token after one green daily run + one Mission Control approval bridge test.

### D. Persistent disk / Postgres (#54/#55)

Option 1, Render paid disk (simplest, keeps SQLite): Render dashboard -> service -> Disks -> Add disk, mount path `/app/data`, smallest size; redeploy; verify by creating a mission, restarting the service, and confirming queue/history survive without GitHub rehydration. Also set `VYNTHERYX_SCHEDULER=1` only on the always-on instance and reconcile `render.yaml` so a blueprint sync cannot reset it.
Option 2, external Postgres (free tiers exist but check card verification first): provision, set `DATABASE_URL` secret on host, requires a code slice first (repositories are SQLite `DatabaseSync` today — no Postgres adapter exists yet, so this is Remaining-code + External-account, not config-only).
Either way, back up before switching and keep committed `reports/` as the audit trail.

### E. Container / network isolation for generated code (#3)

Current sandbox is process-only with network open — do not run truly untrusted code in it. Owner/host options, cheapest first:
1. Run generated apps/tests in a throwaway Docker container: `docker run --rm --network none --read-only --memory 256m --cpus 1 -v <app>:/app:ro -w /app node:24-alpine node --test` (needs Docker on the host; Render free cannot do this).
2. On a VM you control (Oracle/local), same container flags plus a non-root user and tmpfs `/tmp`.
3. Code slice to wire it: make `runSandboxed` prefer container execution when `VYNTHERYX_SANDBOX_CONTAINER=1`, fall back to process sandbox with the honest label. Until then the UI/docs must keep saying network NOT blocked.

### F. Delete quarantined agent folders (#17)

Snapshot pushes cannot delete. In a local clone (or GitHub web UI, folder by folder):
```bash
git rm -r agents/ai_ml agents/ai_ml_engineer agents/aiml-engineer agents/backend agents/cpp agents/database_engineer agents/exampleAgent agents/frontend
git commit -m "chore: delete quarantined stray agent folders"
git push
```
Then remove the quarantine list entries in `agents/registry.mjs`/`scripts/run-agent-tests.mjs` in a follow-up commit and confirm root `npm test` still reports exactly 25 agents. Check first that nothing imports from those folders (`grep -R "agents/ai_ml\|exampleAgent" apps agents --include='*.ts' --include='*.mjs'`).

### G. Repo settings (#89/#91/#94)

- About: repo page gear icon -> description `VYNTHERYX — 25-agent autonomous AI software engineering org. Fake-done is mechanically blocked: real diff + tests + hashed build artifact + human screenshot approval.`, website `https://vyntheryx.onrender.com`, topics `ai-agents, autonomous-agents, typescript, good-first-issue`.
- Settings -> Security: enable secret scanning + push protection + Dependabot alerts (free for public repos).
- Branch protection: Settings -> Branches -> rule for `main` requiring CI status check; decide deliberately how the bot's direct-to-main commits coexist (required checks yes, required PR review would break the current engine flow).
- Render dashboard: rename service from vyntrix-core only there (renaming in `render.yaml` creates a second service).

