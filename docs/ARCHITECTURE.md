# VYNTHERYX System Architecture

**VYNTHERYX** (*Autonomous Intelligence. Infinite Engineering.*) is structured as a modular TypeScript monorepo separating shared domain contracts, the Fastify backend/AI engines, persistent SQLite storage, isolated application runtimes, and the React Control Center.

## Workspace Layout

```text
vyntheryx/
├── packages/
│   └── shared/               # Zod schemas & TypeScript DTOs shared by API & UI
├── apps/
│   ├── api/                  # Fastify REST/SSE server, Cognitive Engine, Orchestrator, Scheduler
│   └── web/                  # React 19 + Vite + Tailwind CSS Control Center
├── applications/             # Autonomously built runnable full-stack applications
├── reports/                  # Persisted Markdown daily engineering & audit reports
├── documentation/            # Generated SVG brand assets & technical docs
├── bug-reports/              # Defect evidence & verification logs
├── docs/                     # Platform architecture, API & security guides
└── .github/workflows/        # CI verification & cloud daily 06:00 AM IST workflow
```

## Subsystems

1. **ModelGateway (`apps/api/src/ai/gateway.ts`)**
   - Unified adapter interface over Google Gemini (`@google/genai` Interactions API), OpenAI-compatible endpoints, Anthropic Claude, and local Ollama.
   - Enforces IPv4-first DNS ordering (`dns.setDefaultResultOrder('ipv4first')`) for Windows/dual-stack reliability and refuses to fabricate outputs when unconfigured (HTTP `428`).

2. **Cognitive Engine (`apps/api/src/engine/cognitive-engine.ts`)**
   - Multi-stage SSE pipeline: Memory Recall → Intent & Mode Classification (`auto` + 9 specialized modes) → Alternative Comparison & Decomposition → Tool Loop → Adversarial Verification Audit → Verified Synthesis → Memory Consolidation.

3. **ThinkSpace & 8-Role Innovation Lab (`apps/api/src/engine/thinkspace-ai.ts`)**
   - Interactive spatial node-edge graph paired with an 8-role collaborative evaluation engine (`Innovator`, `Architect`, `Critic`, `Researcher`, `Strategist`, `Optimiser`, `Risk Analyst`, `Final Decision Agent`), feasibility scorecards, and direct conversion into executable applications.

4. **12-Agent Workforce & DAG Orchestrator (`apps/api/src/engine/orchestrator.ts`)**
   - Coordinates 12 specialist agents with typed schemas, tool permissions, topological DAG scheduling (`sanitizeTaskDag`), live SSE telemetry, cancellation, and per-agent latency/token metrics.

5. **Autonomous Application Factory & Runner (`app-factory.ts`, `app-runner.ts`, `bug-repair.ts`)**
   - Generates self-contained Node.js 24 + `node:sqlite` + HTML + `node:test` apps under `applications/<slug>/`, validates syntax (`node --check`), runs automated tests, launches isolated child-process previews, and performs snapshot-guarded self-repair.

6. **GitHub Ecosystem, Daily Engineering & Growth (`github-ecosystem.ts`, `daily-engineering.ts`, `bot-publisher.ts`, `growth-engine.ts`)**
   - Manages GitHub Issues, verified commits (`#<issue>`), independent specialist bot repositories, daily 06:00 AM IST autonomous improvement runs (target: up to 10 verified commits), and ethical developer marketing assets.
