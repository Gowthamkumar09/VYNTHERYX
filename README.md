# VYNTHERYX

## ▶ Try VYNTHERYX live: [https://vyntheryx.onrender.com](https://vyntheryx.onrender.com)

**Open the live website to try it:** <https://vyntheryx.onrender.com> — no account needed to look around (public read-only dashboard); optional guided public login only for your own saved demo missions; operator controls stay authenticated.

![VYNTHERYX live dashboard](apps/web/public/og.svg)

> **Last daily run proof:** [2027-01-02 report](reports/daily-engineering-2027-01-02.md) — honest result 0/10 shipped that day (guardrails blocked weak patches; sweep 25/25 clean). Daily reports for every day are in [`reports/`](reports/); a 0 is reported as 0, never hidden.

> Renamed from VYNTRIX to **VYNTHERYX** on 2026-12-24 (name collision with existing AI companies). Legacy `VYNTRIX_*` env vars still work as fallbacks only when the `VYNTHERYX_*` name is unset (new name always wins); rename secrets to `VYNTHERYX_*` — legacy fallback removal is planned for **2027-03-01**. Historical daily reports keep the old name.


**VYNTHERYX is an autonomous AI software engineering organisation** — 25 specialist
agents that discover real software problems, design a solution, build it in the best
language for the job (C/C++, Python, Java, Node.js), test it, and publish it as its
own GitHub repository only when it passes a quality gate: real tests, a README whose
claims match the code, a runnable example, and a LICENSE.

- **Live:** https://vyntheryx.onrender.com

**About / FAQ:** https://vyntheryx.onrender.com/about.html · **Features:** https://vyntheryx.onrender.com/features.html · **Use cases:** https://vyntheryx.onrender.com/use-cases.html · **Limits:** https://vyntheryx.onrender.com/limits.html · **Creator:** [Gowtham Kumar Pittu](https://github.com/Gowthamkumar09)

> **Creator identity:** Gowtham Kumar Pittu — exact GitHub username **Gowthamkumar09** (G-o-w-t-h-a-m-k-u-m-a-r-0-9), not “govthamkumar09”. Official repository: https://github.com/Gowthamkumar09/VYNTHERYX

**Keywords:** autonomous AI software engineering, multi-agent system, AI agents, open-source developer tools, Issue Scout, Mission Control, evidence-gated code generation, AI code review, TypeScript, Fastify, React.
- **Contribute:** [CONTRIBUTING.md](CONTRIBUTING.md) — start with a `good first issue`, comment before starting.
- **Quickstart:** `npm install && npm test && npm run build` (Node 20+; no API keys needed for tests).
- **How it works:** a daily autonomous run proposes work security-first from open
  issues, then fills remaining slots with global problem discovery. A patch closes an
  issue only when its tests actually run and pass — no verified test, no merge claim.
- **Honest status (updated 2027-01-02):** the daily loop is alive — latest
  report [2027-01-02](reports/daily-engineering-2027-01-02.md) shipped 0/10
  (guardrails blocked weak patches) with the 25-agent sweep 25/25 clean.
  Generated-repo publishing last added a repo on 2026-12-28; since then the
  loop has been issue-driven on this repo, so no new generated repos is
  expected, not a silent stop. The ML predictor below is collecting data
  and is **not trained yet** — see the honest limits in that section.

## How VYNTHERYX improves itself

- **Self-improve engine:** 2 of the 10 daily slots are reserved for VYNTHERYX
  proposing new features for *itself* (the other 8 stay issue-driven,
  security-first). Proposals must pass a quality gate — concrete problem,
  testable acceptance criteria, real target files — before they even queue.
  Guardrails reject workflow/secret/lockfile changes; tests still decide.
- **ML patch predictor:** every patch attempt (verified, guardrail-rejected,
  test-failed, judge-rejected) is logged as one labelled row in
  `reports/ml/patch-attempts.jsonl` — numbers/categories only, no code or
  prompts. The model is a gradient-boosting + logistic-regression ensemble
  with hashed text embeddings, dependency-free. It trains only after
  **200+ real attempts** (~6 weeks at the observed ~5 trainable attempts/day; 10/day was optimistic) and is used only if it beats
  the baseline; until then queue ordering uses a labelled heuristic.
  Details: [`docs/ML_PATCH_PREDICTOR.md`](docs/ML_PATCH_PREDICTOR.md).
- **Glimmer judge:** Muse Glimmer 1.5 30B reviews each guardrail-passing
  patch as a second opinion (HuggingFace → OpenRouter free fallback).
  A hard reject earns one repair retry with the judge's reasons — but the
  judge never ships or blocks alone; guardrails + tests decide.
- **Multi-provider fallback:** free-first chain Groq → Gemini → OpenRouter
  (free router) → Cerebras → Mistral → Together → SambaNova → HuggingFace →
  OpenAI → Anthropic, only for providers with keys. No-credit/auth providers
  are circuit-broken and skipped fast instead of stalling the run; every
  provider call has a hard timeout. Invalid-JSON replies exclude that
  provider on the next attempt.
- **Repair retry:** when a patch fails tests or guardrails, the real failure
  output is fed back and the model regenerates once — instead of dying
  silently.
- **Speed cap:** the daily task loop self-caps at a 12-minute budget with
  `[daily +mm:ss]` progress logs; unfinished tasks are deferred and named
  in the report, not silently dropped.
- **Test wiring:** root `npm test` runs the API suite plus every
  registered agent's tests (25 agent suites + 1 shared `_shared` suite = 26 suites; there are exactly 25 agents), so a bot-written test actually runs
  before its patch can verify.
- **Advanced feature pack (added 2026-12-26, `ef7cc32`):** ten new systems,
  explained in depth below. Deterministic-first, per-feature opt-outs
  plus a master switch, honest v1 limits in
  [`docs/ADVANCED_FEATURES.md`](docs/ADVANCED_FEATURES.md).

### The daily flow, end to end

1. **Queue:** open issues seed the day security-first; global discovery
   fills leftover slots; 2 of 10 slots are reserved for self-improve
   proposals. Dedupe checks existing apps, the generated-repos table and
   every owner repository (including archived) before anything new is made.
2. **Recall:** codebase memory retrieves relevant code chunks and similar
   past failures, so the patch prompt starts from experience, not amnesia.
3. **Advise:** one core agent (Research / Architect / Backend / Testing /
   Security, max 5 calls/run) reviews the task; its verdict and risks go
   into the patch prompt. Advisory only — it cannot ship anything.
4. **Generate:** the smart provider router picks a model by task
   complexity inside the free-first fallback chain; invalid JSON excludes
   that provider on retry; no-credit providers are circuit-broken.
5. **Judge:** guardrails reject unsafe paths/patterns, the security
   scanner blocks critical findings, the Glimmer judge gives a second
   opinion, and agent debate + voting decides — with a security veto that
   can never be outvoted.
6. **Verify:** auto-generated contract tests cover brand-new modules, then
   the full suite runs (API tests + 25 agent suites + 1 shared suite + web shell tests; exact test count grows, see CI). Failure
   feeds the real output back for one repair retry; self-healing CI
   diagnosis explains the failure class.
7. **Ship or stay honest:** verified patches commit; generated apps get
   their own repository only through the quality gate (real tests, README
   claims matching code, runnable example, LICENSE). Everything else is
   deferred and named in the daily report — never fake green.
8. **Learn:** every attempt is logged for the ML patch predictor
   (not trained until 200+ real attempts) and failure memory.

### The 10 advanced features (added 2026-12-26)

| # | Feature | How it works |
|---|---|---|
| 1 | Agent debate + voting | Weighted core-agent votes (Security 1.6, Testing 1.4, Architect 1.2, Backend 1.0, Research 0.8) + deterministic Testing/Security votes + Glimmer score. Security veto cannot be outvoted; a debate reject earns a repair retry. |
| 2 | Codebase memory / RAG | Offline hashed embeddings over bounded repo chunks + failure memory (`reports/memory/failures.jsonl`). Similar failures and relevant code are recalled into patch prompts. No hosted embedding API, no keys. |
| 3 | Self-healing CI | Pattern diagnosis for test/typecheck/lockfile/provider-limit/timeout/secret-scan/permission failures. Safe classes queue fix tasks; secret/permission issues never auto-queue. |
| 4 | Auto test generation | Contract tests only in executed test paths; the daily loop adds one for brand-new API modules that arrive without a test. |
| 5 | Security scanner | Committed-secret patterns, unsafe patterns (eval, shell/SQL interpolation, TLS off, wildcard CORS), unpinned dependencies. Findings never print secret values; critical findings block the patch into repair. |
| 6 | PR reviewer agent | Risk score + comment draft for external PRs. `requiresApprovalToPost` is always true — it never posts by itself. |
| 7 | Mission Control | Goal → plan → operator Approve & Queue → daily execution. Feature status is public read-only; planning/approval is operator-only. |
| 8 | Multi-repo manager | Health scoring across the owner's repositories, archived separated, worst-first attention list. |
| 9 | Smart provider router | Complexity-based model ordering inside the free-first fallback; explicit provider choice and circuit breaker still win; small tasks are token-capped. |
| 10 | Release manager | Semver bump + grouped changelog/release-notes drafts. Publishing always needs operator approval. Honest status: no GitHub release/tag has been cut yet — drafts only so far. |

### Public view vs operator control

Visitors to https://vyntheryx.onrender.com see a **public read-only
view** with no account and no token prompt: agents, counters and
advanced-feature status. The optional guided public login (guest/account)
only saves your own isolated demo-mission plans — it grants no operator
access, code execution or publishing.
Every write/control endpoint and sensitive read (providers, memory,
settings, files, Mission Control planning) requires the operator token —
verified: a write attempt without a token returns 401. Nobody else can
change anything.

### First external contribution

PR #12 by [@ashishdhillon](https://github.com/ashishdhillon) — manifest
JSON-schema validation on load for all 25 agents, with tests wired into
the root test command — was rebased cleanly, passed CI, and **merged on
2026-12-26**. VYNTHERYX's first external contributor.

### Honest v1 limits

Daily-loop debate is single-round: one core-agent LLM vote (when a
provider answers) + deterministic Testing/Security votes + judge score.
No LLM signal or judge < 50/100 forces "revise" — deterministic votes
alone never manufacture a proceed/100. A bounded multi-round debate
exists via API (`/advanced/debate/multi-round`) but the daily loop
does not spend free-tier quota on it. Embeddings are hashed, not hosted.
CI diagnosis is pattern-based and says `unknown` instead of guessing.
Generated tests are contract tests. PR/multi-repo/release inputs come
via API — no new GitHub polling. The ML predictor is collecting data
and is **not trained yet**. Next daily run is the real proof for the
advanced pack in the report's “Advanced Features” section.

---

## Security Hardening

The following checklist outlines the essential security hardening steps for each agent in the VYNTHERYX ecosystem. Follow these guidelines when developing or extending agents to ensure robust protection against common attack vectors.

### General Hardening Principles (applies to all agents)
- **Input Validation**: Sanitize and validate all external inputs before processing. Use strict schemas or type checks.
- **Credential Handling**: Store secrets using environment variables or a secret manager. Never hard‑code credentials.
- **Command Execution**: Avoid constructing shell commands from user input. Prefer language‑level APIs (e.g., `subprocess.run` with `args` list) and whitelist allowed commands.
- **Error Reporting**: Do not expose stack traces or internal details to end‑users. Log securely instead.

### Agent-Specific Guidance

Real agents live under [`agents/`](agents/).

- **Security Agent** ([`agents/security-agent/`](agents/security-agent/))
  - Validate file paths to prevent directory traversal; enforce file size limits.
  - Verify hostnames/IPs against an allow-list before outbound connections; enforce TLS/SSL.
- **Backend Agent** ([`agents/backend-agent/`](agents/backend-agent/))
  - Validate all external inputs with strict schemas; never hard-code credentials.
  - Whitelist executable commands; never pass raw user strings to a shell.
- **Shared agent CLI** ([`agents/_shared/cli.mjs`](agents/_shared/cli.mjs))
  - Drop unnecessary privileges before spawning child processes.
  - Do not expose stack traces or internal details to end-users.

### How to Contribute
1. Review the above checklist when adding new agents or modifying existing ones.
2. Update this section with any new hardening steps or file references.
3. Run the CI pipeline (`npm test`, `npm run typecheck`, `npm run build`) to ensure no linting or test failures.

---

*For a deeper dive into security practices, see the project's [SECURITY.md](SECURITY.md) file.*

## Next-level features (added 2026-12-26, voice skipped by owner choice)

Nine more systems on top of the 10 advanced features — deterministic-first,
bounded, draft/advisory by default, nothing posts or publishes without
operator approval, and guardrails + executed tests still decide what ships:

1. **Multi-round agent debate** — up to 3 rounds / 15 calls, voters see prior
   dissent; security veto can never be outvoted.
2. **Restricted process runner (not a true sandbox)** — allowlisted `node`/`npm` only, secrets stripped
   from env, timeout + output cap. Honest limit: process isolation only,
   NOT a container/VM and **no kernel network isolation** — a loopback-only
   in-process network guard preload blocks non-loopback TCP/HTTP/fetch,
   DNS resolve APIs and UDP as defence-in-depth, but monkey-patching is
   not a hard boundary. Never run untrusted code in it.
3. **Visual QA agent** — executed source audit in tests, patch guardrails,
   issue closure and daily website verification (shell/pages wired, real
   `/api/v1` endpoints only, no mock/hardcoded data, non-empty errors,
   heading/contrast/overflow safeguards, mobile viewport) plus
   evidence-based mobile+desktop check analysis. Honest limit: no
   headless-browser pixel diff in CI; human screenshot is final word.
4. **Dependency upgrade bot** — risk-ranked upgrade plan, one package at a
   time, restricted-runner tests, rollback on failure; majors need operator approval.
5. **Issue auto-triage** — labels, priority, suggested agent and duplicate
   detection as a draft; posting requires approval.
6. **Observability dashboard** — traces, agent success rate, provider
   quota/cost (operator-only page + API).
7. **Fine-tuned patch model pipeline** — instruction-dataset export from
   real patch attempts. **Not trained yet**: training starts only at 200+
   labelled attempts and must beat the ML predictor on holdout.
8. **MCP plugin system** — scoped tool registry (`read`/`draft`/`operator`);
   unknown or unscoped tools are denied.
9. **Demo/social generator** — LinkedIn/X drafts and a demo video script,
   approval-gated, never posts itself.

Opt out with `VYNTHERYX_NEXT_LEVEL=0` or per-feature env vars in
`.env.example`. Details: `docs/ADVANCED_FEATURES.md`.


## Repositories Created by VYNTHERYX

Every repository below was built, tested and published autonomously by VYNTHERYX. This table updates itself on each successful daily publish; last publish was 2026-12-28.

**Dedupe honesty:** early runs (2026-12-22 to 2026-12-26) published near-duplicates before the dedupe guard was hardened — `stridekv-sdk`/`stridekv-python-sdk`, `demographic-bias-auditor`/`demographic-bias-t2i-evaluator`, `worldshop-realtime-editor`/`worldshop-scene-editing`. They are kept listed, not hidden, and no new generated repo has been published since 2026-12-28. Cleanup/archiving of the duplicates is a pending owner decision; nothing is deleted silently. `applications/` in this repo holds 21 application folders (including unpublished, archived and near-duplicate old versions); only the published generated repos are listed below, one row per slug.

<!-- VYNTHERYX:GENERATED-REPOS:START -->
| Repository | What it does | Created |
| --- | --- | --- |
| [stridekv-sdk](https://github.com/Gowthamkumar09/stridekv-sdk) | A lightweight Python SDK that simulates adaptive KV‑cache reuse for long‑context decoding, letting developers experiment with cache‑working‑set strategies without external dependencies. | 2026-12-22 |
| [demographic-bias-auditor](https://github.com/Gowthamkumar09/demographic-bias-auditor) | CLI tool to compute demographic bias scores for occupations from provided demographic counts. | 2026-12-23 |
| [demographic-bias-t2i-evaluator](https://github.com/Gowthamkumar09/demographic-bias-t2i-evaluator) | A lightweight Python library that lets developers register any text‑to‑image model and compute simple demographic bias metrics (e.g., gender representation) over a set of prompts. | 2026-12-23 |
| [stridekv-python-sdk](https://github.com/Gowthamkumar09/stridekv-python-sdk) | Python SDK for adaptive KV‑cache reuse in long‑context decoding. | 2026-12-23 |
| [websitebench-devtool](https://github.com/Gowthamkumar09/websitebench-devtool) | A stdlib‑only Python library that fetches a page, extracts a simple UI component tree, and emits placeholder code – addressing the WebsiteBench benchmark gap. | 2026-12-24 |
| [ai-decision-explainability-sdk](https://github.com/Gowthamkumar09/ai-decision-explainability-sdk) | A lightweight, stdlib‑only Python SDK that generates human‑readable explanations for AI decisions, helping developers provide audit‑ready justifications for approvals or declines. | 2026-12-25 |
| [mo-gepa-prompt-refinement](https://github.com/Gowthamkumar09/mo-gepa-prompt-refinement) | Pareto-aware multi-objective search for prompt refinement balancing accuracy and token cost. | 2026-12-26 |
| [worldshop-realtime-editor](https://github.com/Gowthamkumar09/worldshop-realtime-editor) | A lightweight Python application enabling training-free in-rollout editing of autoregressive world model states. | 2026-12-26 |
| [worldshop-scene-editing](https://github.com/Gowthamkumar09/worldshop-scene-editing) | A Python developer tool for intercepting and editing chunks in interactive autoregressive world model generation pipelines without retraining. | 2026-12-26 |
| [edgecase-ehr-diagnostic-tool](https://github.com/Gowthamkumar09/edgecase-ehr-diagnostic-tool) | A lightweight Python CLI that loads a small built‑in rare‑case knowledge base and predicts a diagnosis from given symptoms using simple rule‑based matching, demonstrating how anomalous EHR data can be | 2026-12-27 |
| [large-deletion-scanner](https://github.com/Gowthamkumar09/large-deletion-scanner) | Scans diff statistics to detect and flag unusually large code deletions before merge. | 2026-12-28 |
<!-- VYNTHERYX:GENERATED-REPOS:END -->
