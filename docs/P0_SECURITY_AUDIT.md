# P0 security audit (ChatGPT 145-item roadmap, verified 2026-12-31)

Verdict key: **Fixed** = shipped in this slice · **Already** = existed before
the review · **Partial** = real but bounded by free hosting/owner action ·
**Roadmap** = feature suggestion, not a present bug.

## P0 items 1–15

| # | Claim | Verdict |
|---|---|---|
| 1 | Generated apps inherit server secrets (`...process.env`) | **TRUE → Fixed.** `app-runner`, generated-app verification (Node/Python/C/C++/Java) and agent-test verification now use an allowlist child env (`security/child-env.ts`); GitHub/provider/operator secrets and `NODE_OPTIONS` never reach children. Regression test included. |
| 2 | Weak sandbox isolation | **TRUE → Partial.** Process isolation only (allowlisted command, `shell:false`, stripped env, timeout, cwd confined, 256 MB heap cap, max 3 previews). No container/VM isolation is claimed; free Render cannot provide it. |
| 3 | No network isolation for generated code | **TRUE → Partial.** Previews bind loopback; outbound network is NOT blocked. Honest limit, needs container/host change. |
| 4 | SSRF in main `web_fetch` | **TRUE** — fixed in the concurrent SSRF slice (DNS/IPv6/redirect validation), not duplicated here. |
| 5 | SSRF in generated Research Agent | **TRUE → Fixed** in both `agents/research-agent` and the bot-publisher blueprint template: DNS-resolved addresses, IPv4+IPv6 private/reserved incl. IPv4-mapped, manual redirects revalidated (max 3), credentials in URL blocked, 10 s timeout, 1 MiB response cap. Residual: DNS-rebinding TOCTOU needs IP-pinned connect; documented in code. |
| 6 | GitHub publishing permissions | **Partial/Already.** Publishing is opt-in env + separate PAT, dedupe fail-closed, quality gate, refuses non-VYNTHERYX repos. Fine-grained token scope is owner-side; per-publish approval gate is in the concurrent slice. |
| 7 | Secret exposure in logs | **Mostly Already → strengthened.** `redactSecrets` covered errors/GitHub paths; generated-app preview logs now redacted too. |
| 8 | Missing rate limits | **TRUE → Fixed.** Per-IP in-memory limits: failed logins 10/15 min, writes 240/min, reads 1200/min → 429 + Retry-After. Single-instance brake; resets on restart. |
| 9 | Missing request-size limits | **TRUE → Fixed.** Fastify `bodyLimit` 1 MiB → 413; research fetch capped 1 MiB. |
| 10 | Missing process resource limits | **Partial → improved.** Timeouts existed; added heap cap, preview concurrency cap, output `maxBuffer` caps, SIGTERM→SIGKILL. No CPU/disk cgroup limits on free host. |
| 11 | Weak authentication lifecycle | **TRUE → Fixed/Partial.** Cookie no longer contains the raw operator token: HMAC-signed, 12 h expiry, HttpOnly/SameSite=Strict/Secure in production, CSRF header on writes. Per-session revocation shipped in Slice 2: server-side session store, logout revokes, login rotates; rotating `VYNTHERYX_API_TOKEN` also invalidates all. |
| 12 | CORS / proxy trust | **Already.** CORS allowlist only (`VYNTHERYX_CORS_ORIGINS`), disallowed origins not reflected (tested); `trustProxy` defaults off, opt-in env. |
| 13 | Untrusted AI output | **Already/Partial.** Patch guardrails, evidence gate (diff+tests+typecheck+hashed artifact+verified commit), judge advisory only. Strict `generateJson` is the concurrent slice. |
| 14 | Path traversal | **Mostly Already → strengthened.** Relative-path validation + workspace confinement existed; added symlink-escape rejection (`safeResolveWithin`) used by app entrypoint and bug-repair read/write. |
| 15 | Dependency/supply-chain security | **Partial.** Lockfile committed, CI build/typecheck/test. Dependabot config shipped in Slice 2 (npm + actions weekly); no SBOM/CodeQL/`npm audit` CI gate yet — roadmap/owner paste. |

## Items 16–145 (summary classification)

- **Already present in v1 form:** orchestrator + specialist agents with
  capability registry (16–18, 23), DAG dependencies (19), shared memory (20–22),
  confidence/debate with mechanical evidence override (24–25), timeouts/retries
  (26–27), sweep health/regression history (28, 81), provider routing/fallback
  + token caps (29–31), human approval for missions/publishing (33, 85, 102),
  benchmark 408/408 (34, 128), acceptance criteria (35), multi-language
  verification pipelines (36, 39–45, 48), repair loop with rollback snapshots
  (47), quality gate + publish gate (53), job recovery/mission rehydration
  (59–60), health checks (65), structured JSON logging + correlation IDs
  (71–72), agent dashboard/workflow chart (73, 96–98), audit trail for missions
  (79), CI on push/PR (93, 117), regression tests (116), quarantined-agent CI
  enforcement (118).
- **Partial / bounded by free hosting:** persistent DB (54 — rehydration from
  repo/GitHub shipped; true write persistence needs external DB/disk), backups
  (55), migrations (56), graceful shutdown (66), config validation (67),
  observability depth (74–84), deployment rollback/verification (91–92),
  coverage reporting (46, 119), integration/e2e/load/failure-injection suites
  (109–115, 120), model-specific pricing (77 — concurrent slice).
- **Roadmap features, not bugs:** distributed workers/horizontal scaling
  (61, 69), staging environment (70), branch-protection/PR workflow for bot
  commits (87–88; owner choice, direct-main is the standing rule), release
  tagging/artifacts (89, 94), items 131–145 long-term features.

## Honest remaining P0 gaps

1. Container sandbox with network-off for generated code (needs paid/host change).
2. External persistent DB/disk for operator-created data.
3. Dependency vulnerability scan + SBOM gate in CI.
4. Owner-only: fine-grained GitHub token scope, duplicate-cron workflow paste,
   deleting 8 quarantined agent folders.
