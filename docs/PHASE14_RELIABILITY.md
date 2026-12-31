# Phase 14 — Reliability slice

Recovery, checkpoint/resume, idempotency, leases, agent permissions, an
independent security publish gate, reproducible-build + license scans,
and disaster-recovery restore verification. Code:
`apps/api/src/engine/reliability.ts`, tests:
`apps/api/test/reliability.test.ts` +
`apps/api/test/application-rehydrate-recovery.test.ts`, scripts:
`scripts/reproducible-build.mjs`, `scripts/license-scan.mjs`.

## Honest limits first

- Checkpoint/lease/idempotency state lives in **one host's SQLite
  file**. It survives a process crash/restart on that host and dedupes
  retries against that host. It is **not** a distributed lock: two
  hosts with two SQLite files can both hold a "lease". Cross-host
  safety needs a shared transactional store (not on the free host).
- On the free host the disk is ephemeral, so durable truth remains the
  git repo (`applications/`, `reports/`) plus any operator-kept backup
  copy. Reliability here makes recovery *correct and tested*, it does
  not invent persistence the host does not provide.
- License scan reads lockfile metadata only; it is not legal advice
  and does not fetch license texts.

## 1. Recovery

- **DB loss:** `rehydrateApplicationsFromDisk()` rebuilds the library
  from `applications/<slug>/` (manifest + README). Recovered rows stay
  `pending` — rehydrated is not re-verified. Tested by building the app
  twice against fresh empty databases and asserting the same library.
- **Corrupted/missing files are skipped, never fatal:** unparseable
  manifest JSON falls back to the README; a manifest path that is a
  directory, an empty folder, a stray file, or a missing
  `applications/` dir all degrade to "not an app". A manifest with
  wrong-typed fields (`"name": 123`) previously crashed the scan on
  `.trim()` and took down recovery for *every* app — fixed with
  type-checked field reads, plus per-app insert isolation
  (`RehydrateResult.failed` counts skipped inserts).
- **Partial/interrupted generation:** `assessGenerationCompleteness()`
  classifies a generated folder `complete | partial | empty` against
  readme/manifest/license/tests/source. Partial is *resumable*
  (generate only the missing parts) and must never publish as-is.
- **Stale running state:** `resetStaleRunning()` resets records stuck
  in `running` past the stale window (default 35 min, matching the run
  lock) or with an unreadable timestamp back to `queued`, with a note.
  Fresh running records are untouched; inputs are never mutated.

## 2. Checkpoint / resume, idempotency, leases

`ReliabilityStore` (node:sqlite, own tables, no migration of existing
tables):

- `saveCheckpoint(runId, step, state)` / `loadCheckpoint(runId)` —
  state is stored canonical-JSON with a sha256 checksum. A tampered or
  torn row fails verification and is reported `corrupted`, never
  trusted. `resumePlan(runId, steps)` returns completed/remaining
  steps; corrupted or unknown-step checkpoints restart from step one
  with an explicit warning.
- `claimIdempotency(key, payload)` — same key + same payload dedupes
  (returns the stored status/result), same key + different payload is
  a conflict, a `failed` attempt may be claimed again (attempts count
  up). `completeIdempotency` / `failIdempotency` close the claim.
- `acquireLease(name, owner, ttlMs)` — one holder at a time; the same
  owner renews; an **expired** lease is reclaimed with a bumped
  **fencing token**, so a zombie owner is detectable
  (`leaseIsCurrent` false, `releaseLease` with the old token refused)
  instead of silently double-running.

## 3. Agent permission capability matrix

`AGENT_PERMISSION_MATRIX` covers all 25 registered agents
(test-asserted against `ALL_AGENT_SLUGS`), least-privilege,
**deny-by-default**: unknown agent or unknown capability is denied. No
agent holds `delete`, `force-push`, `manage-secrets`, or
`approve-own-work` at all. `authorizeAgentAction()` adds the use-time
rule: dangerous capabilities (`publish-repo`, `deploy`,
`merge-to-main`, `delete`, `force-push`, `manage-secrets`) require
approval from a **named human operator** — an agent slug as approver
(including the actor itself) is refused.

## 4. Independent security reviewer publish gate

`independentSecurityReview({ builderSlug, reviewerSlug, files,
manifests, quality, actions, humanApproval })`:

- Reviewer must differ from the builder and hold `security-review`
  capability (security/testing/quality-monitoring agents). Self-review
  blocks.
- Combines the existing top12 scans — `securityEngineerReport()`
  (secret/unsafe patterns) and `dependencySbomScan()` (pinning/source)
  — and blocks on **critical and high** findings (medium/low are
  warnings).
- Runs `checkPublishQualityGate()` when a quality input is supplied.
- Dangerous `actions` without a matching named-human approval yield
  verdict `needs-human-approval` (distinct from a hard `block`).
- Agent opinion never overrides a block; there is no score to argue
  with, only named blockers.

## 5. Reproducible build manifest + license scan

```bash
node scripts/reproducible-build.mjs manifest --out build-manifest.json
node scripts/reproducible-build.mjs verify build-manifest.json
node scripts/license-scan.mjs            # package-lock.json
node scripts/license-scan.mjs --fail-on=strong,unknown,weak
```

- The manifest is deterministic: sorted paths, per-file sha256 +
  bytes, a `manifestHash` over canonical lines, **no timestamps or
  hostnames** — the same tree produces identical manifest bytes on any
  machine. `verify` exits 1 on missing/extra/changed files or a
  manifest whose hash does not match its own file list. Default inputs
  are the repo's build inputs (sources, package.json files, lockfile,
  scripts); `node_modules`/`dist`/`.git` are excluded.
- License scan classifies every resolved lockfile dependency
  permissive / weak-copyleft (MPL/LGPL/EPL) / strong-copyleft
  (GPL/AGPL/SSPL) / unknown, handling SPDX `OR` (least restrictive
  side) and `AND` (most restrictive). Workspace/link entries are
  internal and skipped. Default failure: strong-copyleft or unknown;
  weak-copyleft is flagged by name@version.
- Run on this repo (2026-12-31): 412 dependencies — 400 permissive,
  12 weak-copyleft (all `lightningcss*` MPL-2.0, dev-only), 0 strong,
  0 unknown → exit 0. Build manifest over 134 files verified clean.

## 6. DR restore-verify

`runBackupDrill()` / `scripts/db-backup-drill.mjs` already prove a
backup *copy* is intact. `verifyRestoredBackup(restoredPath, {
requiredTables, expectedSha256 })` proves the **restore**: it opens
the copy read-write as the restored database, runs `integrity_check`,
requires the expected tables, counts rows, checks the recorded drill
sha256, and proves writability with a probe table that is dropped
again. Corrupt/missing copies return `ok: false` with the error —
they never throw. Never point it at the live DB path; restore to a
throwaway path, verify, then swap.

## Evidence

- `node --import tsx --test apps/api/test/reliability.test.ts
  apps/api/test/application-rehydrate-recovery.test.ts
  apps/api/test/application-rehydrate.test.ts` — 16/16 pass
  (shared package must be built first: `npm run build
  --workspace=@vyntheryx/shared`).
- `npm run typecheck --workspace=@vyntheryx/api` — clean.
- Both scripts run against the real repo (results in §5).
