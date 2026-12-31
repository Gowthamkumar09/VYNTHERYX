# Workflow fixes — owner paste required

The Muse GitHub connector cannot push `.github/workflows/*` (403).
Code-level protection already landed (daily run lock in
`apps/api/src/engine/run-lock.ts` refuses overlapping runs), but the
workflows themselves still need these exact edits by the owner.
Do them one file at a time in the mobile browser (github.com, pencil
icon), matching indentation exactly.

## 1. `.github/workflows/global-discovery.yml` — remove duplicate cron, add concurrency, rename

Current top of file has BOTH crons (00:30 UTC duplicates
daily-engineering, plus every 6h) and no concurrency guard.
Replace the `name:` line and the whole `on:` block so it reads:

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

(Delete the `- cron: '30 0 * * *'` line — daily-engineering already
runs at 00:30 UTC / 06:00 IST. Keep only the 6-hourly discovery.)

Also rename inside the file: `Checkout VYNTRIX Monorepo` ->
`Checkout VYNTHERYX Monorepo`, and
`Run Autonomous Global Discovery & Daily Engineering CLI` ->
`Run Autonomous Global Discovery CLI`.

## 2. `.github/workflows/daily-engineering.yml` — add concurrency, rename

Replace the `name:` line with:

```yaml
name: VYNTHERYX Daily Autonomous Engineering (06:00 AM IST)
```

Add directly after the `on:` block (before `jobs:`):

```yaml
concurrency:
  group: vyntheryx-engine
  cancel-in-progress: false
```

Rename step `Run VYNTRIX Daily Engineering Verification` ->
`Run VYNTHERYX Daily Engineering Verification`.

The shared `concurrency.group: vyntheryx-engine` makes GitHub queue
the two workflows instead of running them at the same time.

## 3. `.github/workflows/ci.yml` — rename only

Replace `name: VYNTRIX CI` with `name: VYNTHERYX CI`.

## 4. `.github/workflows/ci.yml` — applications Python tests + smoke (Slice 4, #115/#112)

The scripts already exist and pass locally (`npm run test:applications`
21/21 apps / 71 tests; `npm run smoke` 11/11 after build). CI runners
already have Python 3, and the apps are stdlib-only, so no setup step
or pip install is needed. In `ci.yml`, after the existing
`- run: npm test` line, add exactly (same indentation):

```yaml
      - run: npm run test:applications
      - run: npm run smoke
```

`npm run smoke` boots the built `apps/api/dist` on a temp DB/token, so
it must stay after `npm run build`. Until this paste lands, both checks
are local/manual only — do not claim per-push Python or smoke coverage.

## Owner-only leftovers (not workflow files)

- Repo About description still starts with "VYNTRIX": repo page ->
  gear icon next to About -> replace with a VYNTHERYX description.
- `render.yaml` service name `vyntrix-core` is intentionally NOT
  renamed in code: renaming it there would create a second Render
  service. Rename in the Render dashboard if wanted.
- Stray agent folders (`agents/ai_ml`, `ai_ml_engineer`,
  `aiml-engineer`, `backend`, `cpp`, `database_engineer`,
  `exampleAgent`, `frontend`) are quarantined in code and CI-enforced;
  snapshot pushes cannot delete them. Delete them in the GitHub web
  UI or a local clone when convenient.

## Exact About text (owner, 2 minutes)

Repo page https://github.com/Gowthamkumar09/VYNTHERYX → gear icon next to
About → Description, paste exactly:

```
VYNTHERYX — 25-agent autonomous AI software engineering org. Fake-done is mechanically blocked: real diff + tests + hashed build artifact + human screenshot approval.
```

Website field: `https://vyntheryx.onrender.com`
Topics: `ai-agents`, `autonomous-agents`, `typescript`, `good-first-issue`

Direct workflow edit links (one file at a time, pencil icon):
- https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/global-discovery.yml
- https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/daily-engineering.yml
- https://github.com/Gowthamkumar09/VYNTHERYX/edit/main/.github/workflows/ci.yml
