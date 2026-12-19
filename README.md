# VYNTRIX

**Autonomous Intelligence. Infinite Engineering.**

[![CI](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/ci.yml/badge.svg)](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/ci.yml)
[![Daily Autonomous Engineering](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/daily-engineering.yml/badge.svg)](https://github.com/Gowthamkumar09/VYNTRIX/actions/workflows/daily-engineering.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-cyan.svg)](./LICENSE)

**VYNTRIX** is an autonomous AI software engineering organisation and cognitive intelligence platform. Rather than operating as a single-turn chat wrapper, VYNTRIX integrates a multi-stage Cognitive Engine, an 8-role collaborative ThinkSpace Innovation Lab, a 12-agent autonomous engineering workforce, a self-verifying Application Factory, GitHub Issue & Commit automation, Bug Intelligence with isolated self-repair, a persistent `06:00 AM IST` daily engineering pipeline, and an ethical Developer Growth & Publicity Engine.

---

## Table of Contents

- [Purpose & Vision](#purpose--vision)
- [How VYNTRIX Works](#how-vyntrix-works)
- [System Architecture](#system-architecture)
- [VYNTRIX Cognitive Engine & 9 Operating Modes](#vyntrix-cognitive-engine--9-operating-modes)
- [VYNTRIX ThinkSpace](#vyntrix-thinkspace)
- [AI Workforce & Specialised Agents](#ai-workforce--specialised-agents)
- [AI AGENTS CREATED AND MAINTAINED BY VYNTRIX](#ai-agents-created-and-maintained-by-vyntrix)
- [Application Generation & Autonomous Debugging](#application-generation--autonomous-debugging)
- [GitHub Automation & Daily Engineering (06:00 AM IST)](#github-automation--daily-engineering-0600-am-ist)
- [Deployment & Isolated Previews](#deployment--isolated-previews)
- [Growth & Publicity Engine](#growth--publicity-engine)
- [Installation & Configuration](#installation--configuration)
- [AI Provider Setup & Environment Variables](#ai-provider-setup--environment-variables)
- [Security Architecture](#security-architecture)
- [API Documentation](#api-documentation)
- [Screenshots & Control Center](#screenshots--control-center)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Purpose & Vision

VYNTRIX is engineered to operate like an autonomous technology company powered by specialised AI agents:
1. **Think through problems** using multi-stage constraint analysis, memory recall, and adversarial verification.
2. **Explore & challenge ideas** inside ThinkSpace across 8 distinct specialist perspectives before writing code.
3. **Design, build, and test functional software** in isolated environments with real build checks and automated test suites.
4. **Detect and repair defects** on isolated branches, committing fixes only when verification passes.
5. **Continuously improve its ecosystem** through scheduled daily `06:00 AM IST` engineering audits, GitHub Issue tracking, verified commits, and independent specialist bot repositories.

---

## How VYNTRIX Works

1. **Intelligence & Context Layer:** User requests enter the Cognitive Engine (`apps/api/src/engine/cognitive-engine.ts`), which recalls relevant semantic memory (`memory_nodes`), classifies intent into one of 9 operating modes, evaluates alternatives, executes deterministic/web tools (`ToolRegistry`), audits claims, and persists results to SQLite (`node:sqlite` WAL).
2. **Innovation & Planning Layer:** In **ThinkSpace**, ideas undergo an 8-role evaluation and visual node-edge synthesis before being promoted directly into either the **Multi-Agent DAG Orchestrator** or the **Autonomous Application Factory**.
3. **Engineering & Verification Layer:** The Application Factory generates runnable Node.js 24 + `node:sqlite` + HTML applications with automated `node:test` suites, runs `node --check` and `node --test`, manages live isolated local previews, and reports defects into **Bug Intelligence**.
4. **Autonomous GitHub & Growth Layer:** Verified improvements and applications are tracked through GitHub Issues, committed and verified against `Gowthamkumar09/VYNTRIX` and standalone specialist bot repositories, and prepared for organic developer outreach in the **Growth & Publicity Engine**.

---

## System Architecture

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the complete architectural breakdown.

```text
vyntrix/
├── packages/shared/          # Shared Zod schemas & TypeScript contracts
├── apps/api/                 # Fastify REST/SSE backend, engines, scheduler & SQLite WAL
├── apps/web/                 # React 19 + Vite + Tailwind CSS Control Center
├── applications/             # Autonomously generated & tested runnable apps
├── reports/                  # Persisted daily engineering reports
├── documentation/            # Generated SVG launch banners & architecture docs
├── bug-reports/              # Defect diagnostics & verification evidence
├── docs/                     # Architecture, API, and Security docs
└── .github/workflows/        # CI and 06:00 AM IST cloud automation
```

---

## VYNTRIX Cognitive Engine & 9 Operating Modes

The Cognitive Engine exposes transparent reasoning summaries, constraint lists, tool call traces, verification audits, and controllable persistent memory across **9 operating modes** (plus `auto` intelligent routing):

1. `quick_answer` — Direct verified answers for straightforward queries.
2. `deep_analysis` — Multi-step root-cause, assumption, and trade-off analysis.
3. `brainstorming` — Divergent architectural and product exploration.
4. `research` — Evidence-grounded investigation flagging unknowns explicitly.
5. `engineering` — Production-grade system architecture and reliability design.
6. `coding` — Clean, modular, type-safe implementation with boundary checks.
7. `debugging` — Evidence-first root-cause isolation and minimal verified fixes.
8. `strategic_planning` — Phased milestones, risks, and acceptance criteria.
9. `autonomous_execution` — Tool-augmented multi-step execution and verification.

---

## VYNTRIX ThinkSpace

ThinkSpace combines two synchronized environments:
- **8-Role Innovation Lab:** Runs structured analysis from **The Innovator**, **The Architect**, **The Critic**, **The Researcher**, **The Strategist**, **The Optimiser**, **The Risk Analyst**, and **The Final Decision Agent**, producing a transparent Feasibility Scorecard, alternative directions, implementation roadmap, and one-click **Convert Idea to Executable Project**.
- **Spatial Synthesis Graph:** Interactive pan/zoom canvas with typed nodes (`hypothesis`, `evidence`, `question`, `synthesis`, `agent_output`, `note`), directed edges (`supports`, `contradicts`, `derives`, `refines`, `depends_on`), and AI actions (`expand`, `alternatives`, `critique`, `synthesize`).

---

## AI Workforce & Specialised Agents

VYNTRIX maintains 12 core specialist engineering roles with defined input/output JSON schemas, tool permissions, and real SQLite performance telemetry (`tasksCompleted`, `tasksFailed`, `avgLatencyMs`, `totalTokens`):

1. Idea Intelligence Agent
2. Research Agent
3. Software Architect Agent
4. Frontend Developer Agent
5. Backend Developer Agent
6. Database Engineer Agent
7. Testing Engineer Agent
8. Debugging Engineer Agent
9. Documentation Agent
10. GitHub Engineer Agent
11. Deployment Engineer Agent
12. Quality and Monitoring Agent

---

## AI AGENTS CREATED AND MAINTAINED BY VYNTRIX

| Agent Name | Responsibility | Capabilities | Technologies | GitHub Repository | Status | Latest Verified Update |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| VYNTRIX-Backend-Agent | Backend Developer Agent | Validates HTTP API route definitions, health endpoints, and generates structured Node.js backend service scaffolds. | Node.js 24, node:http, ESM, node:test | [Gowthamkumar09/VYNTRIX-Backend-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Backend-Agent) | active | 2026-12-19 |
| VYNTRIX-Database-Agent | Database Engineer Agent | Inspects SQLite databases and SQL migrations for WAL mode, foreign key integrity, and indexed lookup hygiene. | Node.js 24, node:sqlite, SQL, node:test | [Gowthamkumar09/VYNTRIX-Database-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Database-Agent) | active | 2026-12-19 |
| VYNTRIX-Debugging-Agent | Debugging Engineer Agent | Runs JavaScript/ESM syntax verification, parses error stack traces, and guards patch verification. | Node.js 24, node:child_process, node:test | [Gowthamkumar09/VYNTRIX-Debugging-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Debugging-Agent) | active | 2026-12-19 |
| VYNTRIX-Deployment-Agent | Deployment Engineer Agent | Verifies Dockerfile readiness, health probe endpoints, and runtime port bindings before deployment. | Node.js 24, Docker, HTTP Fetch, node:test | Built & tested locally (pending GitHub publish) | planned | 2026-12-19 |
| VYNTRIX-Documentation-Agent | Documentation Agent | Audits Markdown documentation quality, computes README completeness scores, and checks local file links. | Node.js 24, ESM, Markdown, node:test | [Gowthamkumar09/VYNTRIX-Documentation-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Documentation-Agent) | active | 2026-12-19 |
| VYNTRIX-Frontend-Agent | Frontend Developer Agent | Audits HTML/JSX frontend views for responsive viewport metadata, accessibility semantics, and interactive hygiene. | Node.js 24, ESM, HTML/ARIA, node:test | [Gowthamkumar09/VYNTRIX-Frontend-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Frontend-Agent) | active | 2026-12-19 |
| VYNTRIX-GitHub-Agent | GitHub Engineer Agent | Enforces conventional commit messages, inspects git working tree status, and blocks secret leaks before commits. | Node.js 24, Git CLI, ESM, node:test | Built & tested locally (pending GitHub publish) | planned | 2026-12-19 |
| VYNTRIX-Monitoring-Agent | Quality and Monitoring Agent | Computes percentile latency telemetry (p50/p95/p99), error rates, and probes live service endpoints. | Node.js 24, ESM, Telemetry Math, node:test | Built & tested locally (pending GitHub publish) | planned | 2026-12-19 |
| VYNTRIX-Quality-Agent | Quality and Monitoring Agent | Scans source repositories for accidental credential leaks, oversized modules, and code quality hygiene. | Node.js 24, ESM, Security Regex, node:test | Built & tested locally (pending GitHub publish) | planned | 2026-12-19 |
| VYNTRIX-Research-Agent | Research Agent | Autonomous technical research agent with SSRF-guarded web extraction, source comparison, and structured evidence synthesis. | Node.js 24, ESM, node:net, node:test, Gemini API | [Gowthamkumar09/VYNTRIX-Research-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Research-Agent) | active | 2026-12-19 |
| VYNTRIX-Software-Architect | Software Architect Agent | Analyzes repository module graphs, enforces clean layer boundaries, and generates component architecture blueprints. | Node.js 24, ESM, node:fs, node:path, node:test | [Gowthamkumar09/VYNTRIX-Software-Architect](https://github.com/Gowthamkumar09/VYNTRIX-Software-Architect) | active | 2026-12-19 |
| VYNTRIX-Testing-Agent | Testing Engineer Agent | Discovers and runs Node.js test suites in isolated subprocesses and reports exact pass/fail metrics. | Node.js 24, node:test, node:child_process | [Gowthamkumar09/VYNTRIX-Testing-Agent](https://github.com/Gowthamkumar09/VYNTRIX-Testing-Agent) | active | 2026-12-19 |

---

## Application Generation & Autonomous Debugging

- **Application Factory:** Turns a specification or ThinkSpace Lab decision into a runnable application under `applications/<slug>/` with `server.mjs` (`node:http` + `node:sqlite`), `public/index.html`, `test/app.test.mjs`, `README.md` (*"Created by VYNTRIX AI"*), and `vyntrix.meta.json`.
- **Verification Gate:** Automatically executes `node --check` on every generated script and `node --test` in an isolated subprocess before marking `buildStatus` and `testStatus`.
- **Bug Intelligence & Self-Repair:** Scans generated applications for syntax, test, or `/health` errors, snapshots the last known working files, applies patches from the Debugging Engineer Agent, re-runs full verification, and rolls back immediately if any check fails.

---

## GitHub Automation & Daily Engineering (06:00 AM IST)

- **Daily Schedule:** `06:00 AM IST` (`Asia/Kolkata`, equivalent to `00:30 UTC` in `.github/workflows/daily-engineering.yml`).
- **Ten-Meaningful-Commit Target:** Inspects repositories, open GitHub Issues, failed workflows, security findings, and test gaps; creates/updates deduplicated GitHub Issues; generates targeted improvements; runs build/typecheck/tests; commits with issue references (`#N`); pushes; verifies commits via the GitHub API; and produces a transparent **Daily Engineering Report** distinguishing `identified`, `in_progress`, `implemented`, `tested`, `committed`, `pushed`, and `verified`.
- **Zero Fake Commits:** If fewer than 10 genuine improvements exist, only verified legitimate improvements are committed and unmet capacity is reported explicitly.

---

## Deployment & Isolated Previews

- **Local Isolated Previews:** `AppRunner` spawns generated apps on `127.0.0.1:4410–4499`, waits for `GET /health` HTTP `200`, captures runtime logs, and supports embedded previews in **Application Library**.
- **Container Deployment:** Build and run VYNTRIX anywhere using the included [Dockerfile](./Dockerfile) and [docker-compose.yml](./docker-compose.yml).
- **External Deploy Hooks:** Configure an optional webhook URL in **Intelligence Settings** to trigger cloud deployments after verified builds.

---

## Growth & Publicity Engine

Located under **Growth & Publicity** in the Control Center:
- **GitHub Visibility Optimization:** Deterministic README SEO audit (`0–100`), GitHub topic recommendations, and community rules guidance.
- **Launch Campaigns & Approval Calendar:** Multi-channel drafts (`LinkedIn`, `X/Twitter`, `Reddit`, `Dev.to`, `Hashnode`, `Product Hunt`, `GitHub Discussions`) gated by explicit human approval before publishing.
- **Content Studio:** Generates downloadable `1200×630` SVG launch banners, `640×400` project thumbnails, and demo scripts.
- **Growth Analytics:** Pulls real GitHub stars, forks, watchers, open issues, PRs, and 14-day views/clones via the GitHub API without fabricating metrics.

---

## Installation & Configuration

### Prerequisites
- **Node.js** `>= 24.0.0` (uses built-in `node:sqlite`)
- **npm** `>= 10`
- **Git**

### Local Setup

```bash
git clone https://github.com/Gowthamkumar09/VYNTRIX.git
cd VYNTRIX
npm install
cp .env.example .env
npm run build
npm test
npm run dev:api   # API & UI served at http://127.0.0.1:4310
```

For hot-reloading UI development alongside the API:

```bash
npm run dev:web   # Vite dev server at http://127.0.0.1:5173 (proxies /api to :4310)
```

### Docker Setup

```bash
cp .env.example .env
docker compose up --build -d
```

---

## AI Provider Setup & Environment Variables

Configure AI providers either in `.env` or encrypted inside **Intelligence Settings** in the web UI:

| Variable | Description |
| :--- | :--- |
| `PORT` | API/UI listening port (default `4310`) |
| `HOST` | Bind host (`127.0.0.1` local, `0.0.0.0` Docker) |
| `VYNTRIX_DB_PATH` | SQLite database path (default `./data/vyntrix.db`) |
| `VYNTRIX_KEY_PATH` | Local AES-256-GCM master key path (default `./data/.vyntrix.key`) |
| `GEMINI_API_KEY` | Google Gemini API key (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-embedding-001`) |
| `OPENAI_API_KEY` | OpenAI or OpenAI-compatible API key |
| `OPENAI_BASE_URL` | Base URL for OpenAI-compatible endpoints |
| `ANTHROPIC_API_KEY` | Anthropic Claude API key |
| `OLLAMA_BASE_URL` | Local Ollama endpoint (default `http://127.0.0.1:11434`) |
| `GITHUB_TOKEN` | Least-privilege PAT for GitHub Issues, repository sync, and Growth analytics |

---

## Security Architecture

See [docs/SECURITY.md](./docs/SECURITY.md) for full details:
- **AES-256-GCM Encryption at Rest:** Stored API keys and `GITHUB_TOKEN` values are encrypted before hitting SQLite and masked in all API responses.
- **No Secret Commits:** `.gitignore` excludes `.env`, `data/`, `*.db*`, and `.vyntrix.key`, and automated commit guards scan staged diffs for credential patterns.
- **Safe Tooling:** No `eval()`, strict SSRF host filtering on `web_fetch`, path traversal guards on generated code, and zero force-pushing.

---

## API Documentation

Full endpoint documentation is available in [docs/API.md](./docs/API.md).

---

## Screenshots & Control Center

Launch the server (`http://127.0.0.1:4310`) to access all Control Center workspaces:
- **Overview** (`Telemetry, metrics, 06:00 IST schedule & engineering reports`)
- **AI Workspace** (`9 adaptive Cognitive Engine modes & live tool traces`)
- **ThinkSpace** (`8-Role Innovation Lab & Spatial Graph`)
- **Create Application & Application Library** (`Factory, source browser, test logs & live preview`)
- **AI Workforce & Active Missions** (`12 specialized agents & live DAG execution`)
- **Automation Center, Bug Intelligence, GitHub Ecosystem, Deployment Center, Execution History**
- **Growth & Publicity** (`SEO, Launch Campaigns, SVG Studio, Community Discovery, Calendar & Analytics`)

---

## Roadmap

- Multi-repository autonomous daily engineering across all 12 independent specialist bot repositories
- Automated GitHub Issue lifecycle linking commits and verification evidence
- Cloud-native scheduled execution via GitHub Actions (`00:30 UTC` / `06:00 AM IST`)
- Expanded evaluation benchmarks and container-sandboxed test runners

---

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for branch, testing, and verification guidelines.

---

## License

Released under the [MIT License](./LICENSE).
