# VYNTRIX

**Autonomous Intelligence. Infinite Engineering.**

[![CI](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/ci.yml/badge.svg)](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/ci.yml)
[![Daily Autonomous Engineering](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/daily-engineering.yml/badge.svg)](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/daily-engineering.yml)
[![Global Autonomous Discovery](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/global-discovery.yml/badge.svg)](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/global-discovery.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-cyan.svg)](./LICENSE)

**VYNTRIX** is a unified, self-directed autonomous AI software engineering organisation. Rather than acting as a manual chatbot or code-snippet prompt box, VYNTRIX independently discovers real software problems from permitted global sources, evaluates opportunities with semantic duplicate detection, decides optimal architectures and programming languages (**Python, C, C++, Java, Node.js/TypeScript**), coordinates **25 modular specialist agents** inside this monorepo, compiles and tests generated solutions, manages GitHub Issues/PRs/topics, tracks organic open-source growth, and executes scheduled engineering automation daily at **06:00 AM IST (`Asia/Kolkata`)**.

---

## Table of Contents

- [Vision & Autonomous Operating Loop](#vision--autonomous-operating-loop)
- [VYNTRIX Ecosystem](#vyntrix-ecosystem)
- [Unified Monorepo Structure](#unified-monorepo-structure)
- [Global Problem Discovery Engine](#global-problem-discovery-engine)
- [Cognitive Engine & Provider Routing](#cognitive-engine--provider-routing)
- [AI AGENTS CREATED AND MAINTAINED BY VYNTRIX](#ai-agents-created-and-maintained-by-vyntrix)
- [Multi-Language Software Factory](#multi-language-software-factory)
- [GitHub Ecosystem, PR Workflow & Daily Engineering](#github-ecosystem-pr-workflow--daily-engineering)
- [Open-Source Growth & Real GitHub Analytics](#open-source-growth--real-github-analytics)
- [Installation, Docker & Cloud Deployment](#installation-docker--cloud-deployment)
- [AI Provider Setup & Environment Variables](#ai-provider-setup--environment-variables)
- [Security Architecture](#security-architecture)
- [API Documentation & Changelog](#api-documentation--changelog)
- [Contributing & License](#contributing--license)

---

## Vision & Autonomous Operating Loop

```text
GLOBAL RESEARCH FEEDS (GitHub Trending / Issues / Hacker News / ArXiv / Dev.to)
   ↓
PROBLEM DISCOVERY & EVIDENCE COLLECTION (traceable source URLs & classification)
   ↓
SEMANTIC & JACCARD DUPLICATE DETECTION (no duplicate builds)
   ↓
WEIGHTED OPPORTUNITY SCORING & COGNITIVE DECISION ENGINE
   ↓
25-AGENT MONOREPO ORCHESTRATION & MULTI-LANGUAGE SOFTWARE FACTORY
   ↓
AUTOMATED BUILD / COMPILE / UNIT TEST / SECURITY SCAN / 21-SECTION DOCS
   ↓
GITHUB BRANCH / ISSUE / COMMIT / PULL REQUEST / RELEASE VERIFICATION
   ↓
DEPLOYMENT READINESS (/health probes) & DAILY ENGINEERING REPORTS (reports/daily/)
```

Manual interactive consoles (**Cognitive Console**, **ThinkSpace Lab**, and **Factory Override**) remain tucked inside **Diagnostics & System** — never required for autonomous operation.

---

## VYNTRIX Ecosystem

### The loop

```text
GLOBAL FEEDS (GitHub / Hacker News / ArXiv / Dev.to)
        ↓
PROBLEM DISCOVERY + DUPLICATE DETECTION
        ↓
OPPORTUNITY SCORING (Groq gpt-oss-120b)
        ↓
25-AGENT ORCHESTRATION + SOFTWARE FACTORY
        ↓
GUARDRAILS + BUILD + TESTS + SECURITY SCAN
        ↓
VERIFIED COMMITS TO MAIN (+ NEW REPO PER APP)
        ↓
DAILY REPORT → reports/daily/
```

```mermaid
flowchart TD
    A[Global feeds<br/>GitHub · Hacker News · ArXiv · Dev.to] --> B[Discovery + dedupe<br/>shared memory]
    B --> C[Opportunity scoring<br/>Groq gpt-oss-120b]
    C --> D[25-agent orchestration<br/>+ software factory]
    D --> E{Guardrails + build<br/>+ tests + security}
    E -- pass --> F[Verified commit to main<br/>+ optional repo per app]
    E -- fail --> G[Patch rolled back<br/>reason recorded]
    F --> H[Daily report<br/>reports/daily/]
    G --> H
```

### Repository format

```text
VYNTRIX/
├── agents/                        # 25 specialist agents
│   ├── _shared/                   # shared agent utilities
│   ├── idea-intelligence-agent/   # duplicate filtering, uniqueness scoring
│   ├── research-agent/            # SSRF-guarded research extraction
│   ├── product-strategist/        # opportunity scoring, feasibility
│   ├── software-architect/        # dependency graph, cycle detection
│   ├── frontend-agent/            # viewport, ARIA, HTML audit
│   ├── backend-agent/             # HTTP contract, /health checks
│   ├── database-engineer/         # SQLite integrity, migrations
│   ├── c-engineer/                # C11 safety, GCC checks
│   ├── cpp-engineer/              # C++17 RAII, G++ checks
│   ├── python-engineer/           # AST hygiene, unittest
│   ├── java-engineer/             # class alignment, javac
│   ├── javascript-engineer/       # ESM manifest, syntax checks
│   ├── ai-ml-engineer/            # data leakage, feature stats
│   ├── generative-ai-engineer/    # JSON contracts, token cost
│   ├── testing-agent/             # test discovery, isolated runner
│   ├── debugging-agent/           # stack frame extraction
│   ├── security-agent/            # secret scan, SSRF, eval checks
│   ├── performance-agent/         # p50/p95/p99 telemetry
│   ├── documentation-agent/       # 21-section README scoring
│   ├── github-agent/              # commit + tree hygiene
│   ├── deployment-agent/          # Dockerfile + /health probes
│   ├── devops-agent/              # Actions/cron audits
│   ├── quality-monitoring-agent/  # secret guard, quality audit
│   ├── dependency-management-agent/ # unpinned/duplicate deps
│   ├── release-management-agent/  # SemVer from commits
│   └── registry.mjs               # agent discovery + test runner
│
├── applications/                  # autonomously built apps
│   ├── accelerating-video-world-models-edge-darc/  # → own repo, 20 Dec 2026
│   ├── bidirectional-faithfulness-sdk/
│   ├── executable-boolean-feature-annotator/
│   └── ask-twice-scoring-sdk/
│
├── apps/
│   ├── api/                       # Fastify brain: engines, SQLite, queue, CLI
│   │   └── src/
│   │       ├── ai/                # provider gateway (Groq first)
│   │       ├── engine/            # discovery, cognitive, factory,
│   │       │                      # guardrails, evals, app-repo publisher
│   │       └── security/          # auth, validation, redaction
│   └── web/                       # React control centre
│
├── packages/shared/               # Zod schemas, TypeScript contracts
├── reports/daily/                 # YYYY-MM-DD.md engineering reports
├── docs/                          # ARCHITECTURE, API, SECURITY,
│                                  # DEPLOY_24_7, CREATE_APP_REPOS
├── tests/                         # test suites
├── .github/workflows/
│   ├── ci.yml
│   ├── daily-engineering.yml      # 06:00 IST daily
│   └── global-discovery.yml       # every 6 hours
├── Dockerfile / docker-compose.yml
├── render.yaml                    # live demo deploy
└── README.md
```

### The 25 agents, by job

| Group | Agents |
|---|---|
| Think | Idea Intelligence · Research · Product Strategist · Software Architect |
| Build | Frontend · Backend · Database · C · C++ · Python · Java · JavaScript · AI/ML · Generative AI |
| Verify | Testing · Debugging · Security · Performance · Quality Monitoring |
| Ship | Documentation · GitHub · Deployment · DevOps · Dependency Management · Release Management |

Five core agents — Research, Architect, Backend, Testing, Security — run on a
shared LLM + tools framework over the Groq-first gateway. The other 20 are
lightweight deterministic checkers. Live-wiring the core five into every daily
run is Phase 2/3.

### Safety layer

API auth token · CORS allowlist · input validation · secret redaction ·
patch guardrails (no unexecuted tests, unbounded caches, arbitrary file
reads, or secret logging) · per-agent evals · shared-memory dedupe ·
loud failure instead of fake green.

### Automation

- **Daily engineering** — 06:00 IST, GitHub Actions
- **Global discovery** — every 6 hours
- **CI** — on push
- **App repos** — a verified generated app is published as its own public
  repository. First proof, 20 Dec 2026:
  [accelerating-video-world-models-edge-darc](https://github.com/Gowthamkumar09/accelerating-video-world-models-edge-darc)
  — created and pushed (10 files) by VYNTRIX itself, tagged
  `vyntrix-generated`
- **Live demo** — Render (API + control centre, token-locked); Actions is
  the engine, so it runs without a laptop

### Around it

- 8 archived satellite agent repos — consolidated into this monorepo, kept
  as history
- RepoForge — separate local 12-agent app builder with its own catalogue
- GOWTHAM.OS — portfolio presenting VYNTRIX and the other principal works

---

## Unified Monorepo Structure

```text
VYNTRIX/
├── agents/                        # 25 modular self-contained AI engineering agents + registry.mjs
├── applications/                  # Autonomously built multi-language & full-stack apps
├── apps/
│   ├── api/                       # Fastify REST/SSE backend, engines, SQLite WAL, job queue & CLI
│   └── web/                       # React 19 + Vite + Tailwind Control Center monitoring UI
├── packages/shared/               # Shared Zod schemas & TypeScript contracts
├── reports/
│   └── daily/                     # Verified daily engineering reports (YYYY-MM-DD.md)
├── documentation/                 # Generated SVG graphics & architectural references
├── bug-reports/                   # Defect diagnostics & self-repair verification logs
├── docs/                          # ARCHITECTURE.md, API.md, SECURITY.md
├── .github/workflows/             # ci.yml, daily-engineering.yml, global-discovery.yml
├── Dockerfile                     # Container image packaging API + Control Center UI
├── docker-compose.yml             # Local/self-hosted container runtime
└── render.yaml                    # Cloud container deployment manifest
```

---

## Global Problem Discovery Engine

Implemented in `apps/api/src/engine/global-intelligence.ts` (`research_sources` + `discovered_problems` SQLite tables):
- **Automated Public Feed Crawling:** Respects cooldowns, User-Agent identity, SSRF filters, and exponential retry backoff across **GitHub Trending DevTools**, **GitHub Open Engineering Issues**, **Hacker News Ask HN**, **ArXiv CS.SE/CS.AI**, and **Dev.to**.
- **Honest Evidence Classification:** Tags findings strictly as `confirmed_problem`, `reported_problem`, `emerging_opportunity`, `research_hypothesis`, `duplicate_discovery`, or `unverified_claim` — anchored to verified source URLs.
- **Opportunity Scoring & Solution Decision:** Evaluates impact, frequency, severity, feasibility, complexity, and security risk (`0–100`), routing viable problems into `specialised_ai_agent`, `fullstack_web_app`, `developer_tool`, `cli_utility`, `standalone_app`, `improve_agent`, `improve_app`, `oss_contribution`, or `reject`.

---

## Cognitive Engine & Provider Routing

The Cognitive Engine (`apps/api/src/engine/cognitive-engine.ts` + `apps/api/src/ai/gateway.ts`) supports **Groq** (preferred free provider, via its OpenAI-compatible API), **Google Gemini**, **OpenAI-compatible APIs**, **Anthropic**, and **Ollama**. When `GROQ_API_KEY` is set it is resolved first, ahead of Gemini/OpenAI/Anthropic environment providers, tracking real request counts, token input/output counts, failure/rate-limit events, latency averages, and estimated USD cost at `/api/v1/providers/usage`.

---

## AI AGENTS CREATED AND MAINTAINED BY VYNTRIX

All VYNTRIX-owned specialist agents are modularly organized inside `agents/<slug>/` (discovered dynamically via `agents/registry.mjs` and synchronized with SQLite `agent_definitions`). Legacy standalone agent repositories are consolidated cleanly into this monorepo.

| Agent Slug | Role | Capabilities | Location | Verification |
| :--- | :--- | :--- | :--- | :--- |
| `idea-intelligence-agent` | Idea Intelligence Agent | Jaccard duplicate filtering & opportunity uniqueness scoring | [agents/idea-intelligence-agent](./agents/idea-intelligence-agent) | `node --test` |
| `research-agent` | Research Agent | SSRF-guarded HTTP/HTML extraction & keyword synthesis *(consolidated from `VYNTRIX-Research-Agent`)* | [agents/research-agent](./agents/research-agent) | `node --test` |
| `product-strategist` | Product Strategist | Weighted opportunity scoring matrix & feasibility verdict | [agents/product-strategist](./agents/product-strategist) | `node --test` |
| `software-architect` | Software Architect Agent | ESM/TS dependency graph analysis & cycle detection *(consolidated from `VYNTRIX-Software-Architect`)* | [agents/software-architect](./agents/software-architect) | `node --test` |
| `frontend-agent` | Frontend Developer Agent | Responsive viewport, ARIA alt & HTML semantics audit *(consolidated from `VYNTRIX-Frontend-Agent`)* | [agents/frontend-agent](./agents/frontend-agent) | `node --test` |
| `backend-agent` | Backend Developer Agent | HTTP contract & mandatory `/health` endpoint verification *(consolidated from `VYNTRIX-Backend-Agent`)* | [agents/backend-agent](./agents/backend-agent) | `node --test` |
| `database-engineer` | Database Engineer Agent | SQLite `PRAGMA integrity_check`, FK & migration PK/index checks *(consolidated from `VYNTRIX-Database-Agent`)* | [agents/database-engineer](./agents/database-engineer) | `node --test` |
| `c-engineer` | C/C++ Engineer | C11 unsafe buffer detection (`gets`/`strcpy`/`sprintf`) & GCC check | [agents/c-engineer](./agents/c-engineer) | `node --test` |
| `cpp-engineer` | C/C++ Engineer | C++17 RAII, header include guard & G++ validation | [agents/cpp-engineer](./agents/cpp-engineer) | `node --test` |
| `python-engineer` | Python Engineer | Python 3.11 AST hygiene & `py_compile` / `unittest` validation | [agents/python-engineer](./agents/python-engineer) | `node --test` |
| `java-engineer` | Java Engineer | Java 24 class alignment, process safety & JDK `javac` support | [agents/java-engineer](./agents/java-engineer) | `node --test` |
| `javascript-engineer` | JavaScript/Node.js Engineer | Node 24 ESM manifest & `node --check` syntax verification | [agents/javascript-engineer](./agents/javascript-engineer) | `node --test` |
| `ai-ml-engineer` | AI/ML Engineer | Train/test data leakage audits & feature statistics | [agents/ai-ml-engineer](./agents/ai-ml-engineer) | `node --test` |
| `generative-ai-engineer` | Generative AI Engineer | JSON schema contract validation & token cost estimation | [agents/generative-ai-engineer](./agents/generative-ai-engineer) | `node --test` |
| `testing-agent` | Testing Engineer Agent | Recursive test discovery & isolated subprocess `node --test` runner *(consolidated from `VYNTRIX-Testing-Agent`)* | [agents/testing-agent](./agents/testing-agent) | `node --test` |
| `debugging-agent` | Debugging Engineer Agent | Syntax verification & stack frame extraction *(consolidated from `VYNTRIX-Debugging-Agent`)* | [agents/debugging-agent](./agents/debugging-agent) | `node --test` |
| `security-agent` | Security Engineer | Credential pattern scanning, SSRF & unsafe `eval` checks | [agents/security-agent](./agents/security-agent) | `node --test` |
| `performance-agent` | Performance Engineer | Deterministic `p50`/`p95`/`p99` latency telemetry | [agents/performance-agent](./agents/performance-agent) | `node --test` |
| `documentation-agent` | Documentation Agent | 21-section README compliance & completeness scoring *(consolidated from `VYNTRIX-Documentation-Agent`)* | [agents/documentation-agent](./agents/documentation-agent) | `node --test` |
| `github-agent` | GitHub Engineer Agent | Conventional commit enforcement & clean working tree hygiene | [agents/github-agent](./agents/github-agent) | `node --test` |
| `deployment-agent` | Deployment Engineer Agent | `Dockerfile` readiness & live HTTP `/health` latency probes | [agents/deployment-agent](./agents/deployment-agent) | `node --test` |
| `devops-agent` | DevOps Engineer | GitHub Actions workflow, UTC/IST cron & pinned action audits | [agents/devops-agent](./agents/devops-agent) | `node --test` |
| `quality-monitoring-agent` | Quality & Monitoring Engineer | Combined secret leak guard & quality audit runner | [agents/quality-monitoring-agent](./agents/quality-monitoring-agent) | `node --test` |
| `dependency-management-agent` | Dependency Management Engineer | Unpinned wildcard (`*`, `latest`) & duplicate dependency detector | [agents/dependency-management-agent](./agents/dependency-management-agent) | `node --test` |
| `release-management-agent` | Release Management Engineer | SemVer bump calculation from conventional commits | [agents/release-management-agent](./agents/release-management-agent) | `node --test` |

Verify all 25 modular agents at once:

```bash
node agents/registry.mjs test
```

---

## Multi-Language Software Factory

Implemented in `apps/api/src/engine/app-factory.ts`:
- **Node.js 24 Full-Stack ESM + SQLite:** Zero-dependency HTTP/HTML/SQLite apps verified with `node --check`, `node --test`, and live local `/health` runtime probes.
- **Python 3.11:** Standard-library Python modules + `tests/test_app.py` verified via `python -m py_compile` and `python -m unittest discover`.
- **C (C11):** `Makefile`, `include/app.h`, safe `src/*.c`, `tests/test_main.c` compiled & executed via `gcc`.
- **C++ (C++17):** `Makefile`, `include/app.hpp`, `src/*.cpp`, `tests/test_main.cpp` compiled & executed via `g++`.
- **Java 24:** `src/Main.java` + `tests/TestRunner.java` compiled & executed via `javac` and `java -ea`.
- **21-Section Documentation Engine:** Generates complete `README.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, and `SECURITY.md` inside every built project.

---

## GitHub Ecosystem, PR Workflow & Daily Engineering

- **Daily Schedule:** `06:00 AM IST` (`Asia/Kolkata`, `00:30 UTC` in `.github/workflows/daily-engineering.yml` & `.github/workflows/global-discovery.yml`) with SQLite persistent job queue, exponential backoff, dead-letter recovery (`status = 'dead_letter'`), and no dependency on an open browser tab.
- **Issue & PR Lifecycle:** Deduplicated GitHub Issues (`bug`, `enhancement`, `security`, `performance`, `documentation`, `testing`, `feature`, `maintenance`, `agent-improvement`, `automation`), isolated branches, verified PRs, zero force-pushing, and `reports/daily/YYYY-MM-DD.md` audit reports.
- **Ten-Meaningful-Commit Engine:** Aims for 10 verified improvements per day without artificial/empty edits; reports unmet capacity transparently.

---

## Open-Source Growth & Real GitHub Analytics

Located under **Open-Source Growth** (`/api/v1/growth/org` & `/api/v1/growth/overview`):
- Pulls live repository **stars, forks, watchers, open issues/PRs, 14-day views/clones, releases, and contributors** directly from the GitHub API for `Gowthamkumar09/VYNTRIX` and generated applications.
- Strictly prohibits fake stars, bots, or fabricated metrics.

---

## Installation, Docker & Cloud Deployment

### Local Setup

```bash
git clone https://github.com/Gowthamkumar09/VYNTRIX.git
cd VYNTRIX
npm install
cp .env.example .env
npm run build
npm test
node agents/registry.mjs test
npm run dev:api   # Serves API + Control Center UI at http://127.0.0.1:4310
```

### Container & Cloud Deployment

- **Docker Compose:** `docker compose up --build -d`
- **Render Blueprint:** Uses [render.yaml](./render.yaml) targeting `/api/v1/health`
- **Cloud Autonomy Requirement:** For continuous execution while local hardware is powered off, deploy the container to cloud hosting (`render.yaml`) and set `GROQ_API_KEY` (preferred free provider; or `GEMINI_API_KEY`) and `VYNTRIX_PAT` in GitHub Repository Secrets for `.github/workflows/global-discovery.yml` and `.github/workflows/daily-engineering.yml`.

---

## AI Provider Setup & Environment Variables

| Variable | Description |
| :--- | :--- |
| `PORT` | API/UI listening port (default `4310`) |
| `HOST` | Bind host (`127.0.0.1` local, `0.0.0.0` container) |
| `VYNTRIX_DB_PATH` | SQLite database path (default `./data/vyntrix.db`) |
| `VYNTRIX_KEY_PATH` | AES-256-GCM master key path (default `./data/.vyntrix.key`) |
| `GROQ_API_KEY` | Groq API key — **preferred free provider** (no training on inputs/outputs, zero-data-retention available). Also add as GitHub repository secret `GROQ_API_KEY` for Actions automation |
| `GROQ_MODEL` / `GROQ_BASE_URL` | Optional Groq overrides (defaults: `openai/gpt-oss-120b`, `https://api.groq.com/openai/v1`) |
| `GEMINI_API_KEY` | Google Gemini API key (note: Gemini **free-tier** content may be used to improve Google products and may be human-reviewed; paid tier is not) |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | OpenAI-compatible provider credentials |
| `ANTHROPIC_API_KEY` | Anthropic Claude API key |
| `OLLAMA_BASE_URL` | Local Ollama endpoint |
| `GITHUB_TOKEN` | Least-privilege PAT for Issues, PRs, Topics & Growth metrics |
| `VYNTRIX_API_TOKEN` | Bearer token required for `/api/v1/*` (except health). Required for public deployment; unset = loopback-only API |
| `VYNTRIX_CORS_ORIGINS` | Comma-separated CORS origin allowlist (default: localhost dev origins) |
| `RENDER_DEPLOY_HOOK_URL` / `VERCEL_DEPLOY_HOOK_URL` / `NETLIFY_BUILD_HOOK_URL` / `CLOUDFLARE_PAGES_HOOK_URL` | Optional cloud deployment webhook hooks |

---

## Agent Guardrails, Evals & Core Agents (Phase 1)

Autonomous patches must pass **patch guardrails** before they are written: test files must be executed by a real test command, caches must be bounded with TTL, caller-supplied file paths must stay inside an allowed directory, secrets must never be logged (not even partially), and workflow files are never touched by the bot. Every patch is scored by the **agent eval harness** (guardrails + tests + shipping + token efficiency), persisted to SQLite (`agent_evaluations`) and summarised in the daily report. Agents read **shared memory** (recent reports, shipped/failed titles, open issues) before proposing work, and duplicate proposals are skipped.

Five **core agents** (Research, Software Architect, Backend, Testing, Security) share one LLM+tools runner (`apps/api/src/engine/core-agents.ts`) over the Groq-first gateway: structured JSON output validated by schema, capped tokens, sequential execution for free-tier limits, and deterministic guardrail findings that can override an LLM "proceed" verdict. The remaining 20 agents are still lightweight checkers until they are rolled onto this framework — depth over count.

## Security Architecture

See [docs/SECURITY.md](./docs/SECURITY.md): AES-256-GCM secret vault, automated commit secret scanning, SSRF private-host filtering, path-traversal guards, zero hardcoded tokens, and isolated execution checks.

---

## API Documentation & Changelog

- API Reference: [docs/API.md](./docs/API.md)
- Architecture Reference: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- One repo per generated app (opt-in): [docs/CREATE_APP_REPOS.md](./docs/CREATE_APP_REPOS.md) — publish each verified app as its own public `owner/<slug>` repository (`VYNTRIX_CREATE_APP_REPOS=1` + `VYNTRIX_GITHUB_PAT`)
- Changelog: [CHANGELOG.md](./CHANGELOG.md)

---

## Contributing & License

See [CONTRIBUTING.md](./CONTRIBUTING.md). Released under the [MIT License](./LICENSE).
