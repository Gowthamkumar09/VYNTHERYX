# Encrypted operator-state vault

Free hosts (Render free tier) wipe SQLite on restart/redeploy. Operator-created
state behind Memory Vault, Cognitive Console, ThinkSpace Lab, Open-Source
Growth (campaigns/assets/analytics/profiles) and Observability traces is
therefore snapshotted to GitHub and restored on startup.

## How it works

- The only host credential required is the existing fine-grained
  `GITHUB_TOKEN` scoped to **Issues read/write** on this repo (the Mission
  Control bridge token). No Contents permission, no card, no external DB.
- On the first configured startup (initial snapshot) and on every operator
  mutation the server snapshots those tables plus traces,
  scrubs known secrets, gzips, and encrypts with AES-256-GCM. The key is
  derived with scrypt from `VYNTHERYX_API_TOKEN`.
- Ciphertext is stored as chunked comments on one dedicated issue:
  `[VYNTHERYX STATE VAULT] encrypted operator state — do not edit`.
  The public repo sees ciphertext and collection counts only — never
  plaintext operator data or provider keys (provider configs are excluded).
- Hydration merges by row id + `updated_at` with deletion tombstones, so a
  second writer converges instead of clobbering. Workspace ids and
  application ids are remapped (workspace placeholder / application slug)
  because both change after a DB reset.
- Public visitors never receive operator Growth campaigns/assets/analytics,
  Memory, Cognitive, ThinkSpace or trace data; those routes stay
  operator-locked, and Growth overview strips operator rows for visitors.

## Limits (honest)

- Rotating `VYNTHERYX_API_TOKEN` makes older snapshots undecryptable. Sync
  once after rotation to write a fresh snapshot under the new token.
- GitHub comments are not a database: snapshots are capped (~1.5 MB
  plaintext) and oldest traces/steps/assets prune first. Very large
  histories need a real persistent DB/disk.
- Deleting the vault issue/comments deletes the persisted operator state.
- If GitHub is unreachable, local state keeps working and the persistence
  status reports `lastError` instead of claiming success.
- Opt out with `VYNTHERYX_STATE_VAULT=0`.
