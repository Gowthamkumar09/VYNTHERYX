# VYNTHERYX REST & SSE API Reference

Base URL: `http://127.0.0.1:4310/api/v1`

## Health & Tools
- `GET /health` — Service health, provider readiness, and active tool count.
- `GET /tools` — JSON Schema descriptors for executable tools (`memory_search`, `memory_store`, `calculator_eval`, `json_transform`, `web_fetch`, `thinkspace_add_node`).

## Workspaces & Intelligence Settings
- `GET /workspaces` / `POST /workspaces`
- `GET /workspaces/:id/metrics` — Live counts, audit events, reports, and schedule overview.
- `GET /workspaces/:id/settings` / `PATCH /workspaces/:id/settings` — Preferred stack, autonomy policy, IST schedule time, encrypted GitHub PAT, deploy webhook, and token budget.

## Providers & Encrypted Vault
- `GET /providers` / `POST /providers` / `PATCH /providers/:id` / `DELETE /providers/:id`
- `POST /providers/:id/test` — Executes a live connectivity probe and returns measured latency.

## Cognitive Engine (9 Modes)
- `GET /cognitive/sessions?workspaceId=...`
- `GET /cognitive/sessions/:id` / `DELETE /cognitive/sessions/:id`
- `POST /cognitive/run` — Synchronous multi-stage run.
- `POST /cognitive/stream` — Server-Sent Events (`session`, `step.created`, `step.delta`, `completed`, `error`).

## ThinkSpace & Innovation Lab
- `GET /thinkspaces` / `POST /thinkspaces` / `GET /thinkspaces/:id` / `DELETE /thinkspaces/:id`
- `POST /thinkspaces/:id/nodes` / `PATCH /thinkspaces/:id/nodes/:nodeId` / `DELETE /thinkspaces/:id/nodes/:nodeId`
- `POST /thinkspaces/:id/edges` / `DELETE /thinkspaces/:id/edges/:edgeId`
- `POST /thinkspaces/:id/ai` — Graph actions (`expand`, `alternatives`, `critique`, `synthesize`).
- `GET /thinkspaces/:id/lab` / `POST /thinkspaces/:id/lab` — 8-role collaborative evaluation & scorecard.

## Workforce & Multi-Agent Orchestration
- `GET /agents` / `POST /agents` / `PATCH /agents/:id` / `DELETE /agents/:id`
- `GET /orchestrations` / `POST /orchestrations` / `GET /orchestrations/:id`
- `POST /orchestrations/:id/cancel`
- `GET /orchestrations/:id/stream` — Live SSE stream for DAG tasks and tool traces.

## Application Factory, Library & Deployment
- `GET /applications` / `POST /applications` / `GET /applications/:id` / `DELETE /applications/:id`
- `GET /applications/:id/file?path=...`
- `POST /applications/:id/start` / `POST /applications/:id/stop` / `POST /applications/:id/deploy` / `POST /applications/:id/scan`

## Bug Intelligence
- `GET /bugs` / `POST /bugs/:id/repair`

## GitHub Ecosystem, Daily Engineering & Scheduler
- `GET /github/status` / `POST /github/init` / `POST /github/applications/:appId/commit`
- `GET /ecosystem/overview` / `POST /ecosystem/sync`
- `POST /ecosystem/issues` / `POST /ecosystem/bots/publish`
- `POST /ecosystem/daily/run` / `GET /ecosystem/daily/reports`
- `GET /scheduler/overview` / `POST /scheduler/trigger`

## Growth & Publicity Engine
- `GET /growth/overview`
- `POST /growth/applications/:appId/optimize`
- `POST /growth/applications/:appId/campaign`
- `POST /growth/applications/:appId/studio`
- `POST /growth/applications/:appId/analytics`
- `PATCH /growth/campaigns/:id`
