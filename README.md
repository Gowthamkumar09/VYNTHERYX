# VYNTHERYX

> Renamed from VYNTRIX to **VYNTHERYX** on 2026-12-24 (name collision with existing AI companies). Legacy `VYNTRIX_*` env vars still work as fallbacks; rename secrets to `VYNTHERYX_*` when convenient. Historical daily reports keep the old name.


**VYNTHERYX is an autonomous AI software engineering organisation** — 25 specialist
agents that discover real software problems, design a solution, build it in the best
language for the job (C/C++, Python, Java, Node.js), test it, and publish it as its
own GitHub repository only when it passes a quality gate: real tests, a README whose
claims match the code, a runnable example, and a LICENSE.

- **Live:** https://vyntheryx.onrender.com
- **How it works:** a daily autonomous run proposes work security-first from open
  issues, then fills remaining slots with global problem discovery. A patch closes an
  issue only when its tests actually run and pass — no verified test, no merge claim.
- **Honest status:** the daily loop, quality gate, dedupe guard and generated-repo
  publishing are live and shipping verified fixes (2026-12-26 run: 1 verified
  commit + a new generated app repo). The ML predictor below is collecting data
  and is **not trained yet** — see the honest limits in that section.

## How VYNTHERYX improves itself (2026-12-26)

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
  **200+ real attempts** (~3 weeks at 10/day) and is used only if it beats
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
  registered agent's tests (26 suites), so a bot-written test actually runs
  before its patch can verify.
- **Advanced feature pack (2026-12-26):** agent debate + voting with a
  security veto, offline codebase memory/RAG + failure recall,
  self-healing CI diagnosis, auto test generation in executed paths, a
  security scanner (secrets/deps/unsafe patterns), a PR reviewer agent
  (draft comments only), Mission Control (goal → plan → tasks; public
  status, operator-only controls), multi-repo health scoring, a smart
  provider router inside the free-first fallback, and release-manager
  drafts. Deterministic-first, per-feature opt-outs, honest v1 limits in
  [`docs/ADVANCED_FEATURES.md`](docs/ADVANCED_FEATURES.md).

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
3. Run the CI pipeline (`npm test` / `pytest`) to ensure no linting or test failures.

---

*For a deeper dive into security practices, see the project's [SECURITY.md](SECURITY.md) file.*

## Repositories Created by VYNTHERYX

Every repository below was built, tested and published autonomously by VYNTHERYX. This table updates itself on each successful daily publish.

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
| [worldshop-scene-editing](https://github.com/Gowthamkumar09/worldshop-scene-editing) | A Python developer tool for intercepting and editing chunks in interactive autoregressive world model generation pipelines without retraining. | 2026-12-26 |
<!-- VYNTHERYX:GENERATED-REPOS:END -->
