# Create a GitHub repo for each generated app

Opt-in feature: when the daily/discovery run builds a **verified**
application (build + tests passed, patch guardrails passed) and commits it
to `applications/<slug>` in this monorepo, VYNTHERYX can also publish it as
its own public repository: `Gowthamkumar09/<slug>`, with description,
topics, and the app files pushed. The repo URL (or the skip reason) is
recorded in that day's daily report under **Generated App Repositories**.

## Why a PAT is required

The GitHub Actions `GITHUB_TOKEN` is scoped to the VYNTHERYX repository only
and **cannot create new user repositories**. Creating repos needs a
personal access token (PAT) that you create and store as a secret.
VYNTHERYX never logs the PAT and redacts it from errors.

If the feature is off, the PAT is missing, or the GitHub API fails, the
run keeps today's behaviour (app in `applications/<slug>` only), the
report says `repo creation skipped: <reason>`, and the daily run is
**not** failed.

Safety behaviour:

- Only verified apps (build + tests passed) that pass patch guardrails
  are published.
- Slugs and file paths are strictly validated.
- If `owner/<slug>` already exists and was **not** created by VYNTHERYX
  (no "Built autonomously by VYNTHERYX" description marker and no
  `vyntheryx-generated` topic), it is left completely untouched.
- If it is a VYNTHERYX-created repo, files are synced (unchanged files
  skipped), sequentially, with rate-limit backoff.

## Setup (one time, ~5 minutes)

### 1. Create the PAT

On github.com (browser, not the GitHub app):

1. Profile picture → **Settings** → **Developer settings** →
   **Personal access tokens** → **Fine-grained tokens** →
   **Generate new token**.
2. Name: `vyntheryx-create-app-repos`. Expiration: **90 days** (set a
   reminder to rotate it; when it expires, repo creation simply skips
   with a clear reason until you replace it).
3. Resource owner: **Gowthamkumar09**. Repository access:
   **All repositories** (fine-grained tokens cannot create repos unless
   they can access repositories that do not exist yet).
4. Repository permissions — set only:
   - **Administration: Read and write** (create repositories)
   - **Contents: Read and write** (push app files)
   - **Metadata: Read-only** (mandatory)
5. Generate, and copy the token immediately (it is shown once).
   Never paste it in chat, code, or issues.

> Classic PAT alternative: **Tokens (classic)** → Generate, scope only
> `public_repo`, same 90-day expiry. Fine-grained is preferred because
> it expires and is narrower.

### 2. Add the secrets/variable to VYNTHERYX

Repo → **Settings** → **Secrets and variables** → **Actions**:

- New repository **secret**: `VYNTHERYX_GITHUB_PAT` = the token from step 1.
- New repository **variable** (Variables tab): `VYNTHERYX_CREATE_APP_REPOS`
  = `1`.

### 3. Add the workflow env lines (manual paste)

Workflow files cannot be edited by automation here, so paste these two
lines yourself in **both** files. In each file they go directly **below**
the existing `GROQ_API_KEY:` line inside the `env:` block.
**Indentation must match that line exactly: 10 spaces before the name.**

`.github/workflows/daily-engineering.yml` (below line 27,
`          GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}`):

```yaml
          VYNTHERYX_CREATE_APP_REPOS: ${{ vars.VYNTHERYX_CREATE_APP_REPOS }}
          VYNTHERYX_GITHUB_PAT: ${{ secrets.VYNTHERYX_GITHUB_PAT }}
```

`.github/workflows/global-discovery.yml` (below line 39,
`          GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}`): the same two
lines, same 10-space indentation.

Mobile steps: github.com in the phone browser → open the file → pencil
(edit) icon → paste the lines → **Commit changes**. Repeat for the
second file.

### 4. Verify

Run **Actions → VYNTHERYX Daily Autonomous Engineering → Run workflow**
(or wait for 06:00 IST). In `reports/daily/<date>.md`, look for
**Generated App Repositories**: either the new repo URL, or
`repo creation skipped: <reason>` telling you exactly what is missing.

## Local / server use

Same env vars work outside Actions (see `.env.example`):

```bash
VYNTHERYX_CREATE_APP_REPOS=1
VYNTHERYX_GITHUB_PAT=<your token, only in .env / host env, never in git>
# Optional; defaults to the main repo owner:
# VYNTHERYX_GITHUB_OWNER=Gowthamkumar09
```

## Operator approval gate (default on)

A verified app that passes guardrails + the publish quality gate is
published only if its slug is explicitly approved:

```bash
VYNTHERYX_PUBLISH_APPROVED_SLUGS=my-app,other-app
```

Approval is default-on (unset counts as on). To restore autonomous
publishing after the quality gates, explicitly opt out with
`VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=0`.

Unapproved slugs are skipped before any GitHub API call, with the reason
in the daily report. PAT scope stays least-privilege either way:
fine-grained, Administration + Contents read/write, Metadata read-only,
90-day expiry — never a broad classic token, never pasted in chat/git.

## Turning it off

Set the `VYNTHERYX_CREATE_APP_REPOS` variable to `0` (or delete it).
Existing app repos are left as they are.
