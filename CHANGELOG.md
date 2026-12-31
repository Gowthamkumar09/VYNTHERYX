# Changelog

All notable changes to **VYNTHERYX — Autonomous Intelligence. Infinite Engineering.** are documented here.

## [Unreleased] - 2026-12-31
### Added
- Structured JSON logging with one correlationId per run across shared agent modules (loader -> CLI -> validation), `--trace-id` flag honoured, UUID auto-generated when omitted. See `docs/STRUCTURED_LOGGING.md` for honest v1 limits. (Issues #54/#56; #56 had been closed without this code and was reopened before implementing.)

## [Unreleased] - 2026-12-30
### Fixed
- Mechanical completion-evidence gate: issue closure now requires a real diff, passing tests/typecheck, a hashed build artifact and a verified commit; website work also needs verified human screenshot approval.
- Public dashboard surfaces persisted repo history (applications, daily reports, generated repos, ML attempts) instead of empty counters after host restarts.
- SVG growth assets render via inert image data URIs (no inline HTML injection).

## [2.1.0] - 2026-12-26
### Added
- **Advanced feature pack v1:** agent debate + voting (security veto), codebase memory/RAG + failure recall, self-healing CI diagnosis, auto test generation, security scanner, PR reviewer drafts, Mission Control page/API, multi-repo health, smart provider router, release-manager drafts. See `docs/ADVANCED_FEATURES.md` for honest v1 limits.

## [2.0.0] - 2026-12-19
### Added
- **Unified Monorepo Architecture (`agents/`):** Consolidated standalone specialist bots into 25 modular agent packages under `agents/<slug>/` with dynamic discovery (`agents/registry.mjs`) and backend `AgentRegistryService`.
- **Global Autonomous Problem Discovery (`GlobalIntelligenceEngine`):** Automated scanning of permitted public sources (GitHub Trending, GitHub Issues, Hacker News Ask HN, ArXiv CS.SE/AI Atom, Dev.to), semantic/Jaccard deduplication, weighted opportunity scoring, and autonomous solution routing.
- **Multi-Language Software Factory:** Full generation and real compiler/test verification for Python (`py_compile` + `unittest`), C (`gcc`), C++ (`g++`), Java (`javac` + `java`), and Node.js 24 ESM full-stack apps with 21-section README documentation.
- **GitHub Ecosystem & PR Automation:** Branch/PR creation and verified merge helpers, repository topics/metadata sync, standalone repo archival support, and daily reports stored under `reports/daily/`.
- **Deployment & Cloud Ops:** Multi-provider deployment readiness adapters (`local_isolated`, `render`, `vercel`, `netlify`, `cloudflare_pages`), dead-letter queue transitions with exponential backoff, and AI provider usage/cost telemetry.
- **Autonomous Monitoring Hub UI:** Primary Global Intelligence dashboard, 25-agent workforce view, organization GitHub analytics, and dead-letter/usage monitoring.

## [1.0.0] - 2026-12-18
### Added
- Initial VYNTHERYX Cognitive Engine, 9 cognitive modes, ThinkSpace 8-Role Innovation Lab, AES-256-GCM Secret Vault, GitHub Ecosystem tracker, and `06:00 AM IST` persistent scheduler.
