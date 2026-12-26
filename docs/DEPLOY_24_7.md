# VYNTHERYX 24/7 Deployment

VYNTHERYX runs as **one process**: the API serves the built web UI, binds
`0.0.0.0:$PORT`, exposes a public health probe at `GET /api/v1/health`,
and (opt-in) runs an in-process scheduler: daily mission at 06:00 IST +
global discovery every 6 hours, strictly one job at a time with a quiet
gap between jobs so the Groq free tier is not burst past its
tokens-per-minute limit.

You do **not** need the project files locally. GitHub is the source of
truth; both paths below deploy straight from
`Gowthamkumar09/VYNTHERYX` and work from a mobile browser.

## Pick one engine (important)

Do not run two engines at once, or jobs double-run and burn Groq quota:

| Engine | When |
|---|---|
| **GitHub Actions** (already working) | Default. Daily 06:00 IST + discovery every 6h, commits verified patches. Keep `VYNTHERYX_SCHEDULER=0` on the server. |
| **In-process scheduler** (`VYNTHERYX_SCHEDULER=1`) | Only on an always-on host (Oracle VM). Then disable the two workflows in GitHub → **Actions** tab → workflow → **⋯ → Disable workflow**. |

## Environment variables

Never paste secret values into chat, issues, or code. Enter them only in
the host's environment-variable screen (or a local `.env` that is never
committed).

| Variable | Required | What it is |
|---|---|---|
| `GROQ_API_KEY` | Yes, for thinking | Your Groq key from <https://console.groq.com/keys>. Preferred free provider: no training on inputs/outputs, Zero Data Retention available. Same value as the GitHub Actions secret. |
| `VYNTHERYX_API_TOKEN` | **Yes in production** | A long random password **you invent** to protect your own API. Nobody issues it. Generate one in a password manager, or run `openssl rand -hex 32` anywhere. Without it, production fails closed: every `/api/v1/*` route except health returns `401`, and the server log says why. In the web UI, store the same value once via the browser console: `localStorage.setItem('vyntheryx_api_token', '<your token>')`. |
| `GITHUB_TOKEN` | **Yes for Mission Control bridge** | Lets the hosted server create the GitHub issue an approved mission bridges to (Render disk is ephemeral, so without it an approved mission may never reach the daily engine), plus commit/push/issues. `VYNTHERYX_GITHUB_PAT` (legacy `VYNTRIX_GITHUB_PAT`) is accepted as an alias. Use a **fine-grained PAT scoped to only the VYNTHERYX repository** with **Issues read/write** (add Contents read/write only if the server itself must push), and an expiry date. Never paste it in chat. |
| `NODE_ENV` | Yes | `production` (Docker/Render set this for you). |
| `PORT` / `HOST` | Host sets | Render injects `PORT`; app binds `0.0.0.0:$PORT`. Docker/Oracle default `4310`. |
| `VYNTHERYX_SCHEDULER` | Choice | `1` = in-process daily/discovery scheduler. `0` = GitHub Actions is the engine. Default off. |
| `VYNTHERYX_DISCOVERY_INTERVAL_HOURS` | Optional | Default `6` (min 1). Lower = more Groq usage. |
| `VYNTHERYX_DAILY_HOUR_IST` / `VYNTHERYX_DAILY_MINUTE_IST` | Optional | Daily mission time, Asia/Kolkata. Default `06:00`. |
| `VYNTHERYX_JOB_GAP_SECONDS` | Optional | Quiet gap between queued jobs. Default `60`. |
| `VYNTHERYX_CORS_ORIGINS` | Optional | Comma-separated allowlist if the UI is hosted on another origin. Same-origin (normal) needs nothing. |
| `VYNTHERYX_TRUST_PROXY` | Render/nginx | `1` behind a trusted reverse proxy. |
| `VYNTHERYX_DB_PATH` / `VYNTHERYX_KEY_PATH` | Docker sets | SQLite DB + vault key. Must live on a **persistent volume** (`/app/data`) or state resets on redeploy. |

## Option A — Render free (public demo, sleeps)

Good for a shareable link. **Not true 24/7:** free services sleep after
inactivity and wake on the next request (slow first load), the scheduler
pauses while asleep, and there is no persistent disk, so SQLite resets
on redeploy. GitHub Actions remains the always-on engine.

Mobile-browser steps:

1. Open <https://dashboard.render.com> and sign in (GitHub sign-in is easiest).
2. Tap **New + → Web Service**.
3. Connect GitHub and select **`Gowthamkumar09/VYNTHERYX`**.
4. Render reads `render.yaml`: runtime **Docker**, plan **Free**, region
   Singapore, health check `/api/v1/health`. If asked manually, choose
   those values.
5. In **Environment**, add:
   - `VYNTHERYX_API_TOKEN` = the long random value you invented
   - `GROQ_API_KEY` = your Groq key
   - `GITHUB_TOKEN` = fine-grained PAT, only VYNTHERYX repo, Issues read/write (required for Mission Control approval bridge; `VYNTHERYX_GITHUB_PAT` alias also works)
   - Leave `VYNTHERYX_SCHEDULER=0`.
6. Tap **Create Web Service** and wait for the deploy to go green.
7. Open `https://<your-service>.onrender.com/api/v1/health` — expect
   `"status":"ok"`. Then open the root URL for the web UI and set the
   token in `localStorage` as above.

## Option B — Oracle Cloud Always Free VM (true 24/7)

A real always-on server with a persistent Docker volume. Signup needs a
card for identity verification (Always Free resources are not charged),
and free ARM capacity can be unavailable in some regions — retry or pick
another home region if creation fails.

Mobile-browser steps:

1. Sign up at <https://www.oracle.com/cloud/free/>.
2. Console → **Compute → Instances → Create instance**.
3. Image: **Ubuntu 24.04**. Shape: **VM.Standard.A1.Flex** (Always Free
   ARM, e.g. 2 OCPU / 12 GB). Add/save the SSH key pair it offers.
4. Create, note the **public IP**.
5. Console → your VCN → **Security Lists** → add ingress rules:
   TCP `4310` from `0.0.0.0/0` (or `80`/`443` if you add nginx + a domain).
6. SSH in (any SSH app, e.g. Termius, using the saved key) and run:

   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
   sudo usermod -aG docker $USER && newgrp docker
   git clone https://github.com/Gowthamkumar09/VYNTHERYX.git
   cd VYNTHERYX
   cp .env.example .env
   nano .env   # set GROQ_API_KEY, VYNTHERYX_API_TOKEN, VYNTHERYX_SCHEDULER=1
   docker compose up -d --build
   docker compose ps
   curl http://127.0.0.1:4310/api/v1/health
   ```

7. Open `http://<public-ip>:4310` for the UI; set the token in
   `localStorage` as above.
8. Updates later: `git pull && docker compose up -d --build`.
   `restart: unless-stopped` + the `vyntheryx_data` volume keep it running
   24/7 across reboots, with SQLite preserved.
9. If the in-process scheduler is on, disable the two GitHub workflows
   (Actions tab → ⋯ → Disable workflow) so only one engine runs.

## Verify it is really up

- `GET /api/v1/health` → `status: ok`, `environment: production`,
  `schedulerEnabled` matches your choice, `hasConfiguredProvider: true`
  once `GROQ_API_KEY` is set.
- `GET /api/v1/workspaces` without a token → `401` (correct: fail closed).
- Server log on boot prints env, scheduler on/off, and — if
  `VYNTHERYX_API_TOKEN` is missing in production — a clear `[security]`
  error telling you to set it.

## Optional GitHub Actions schedule change (manual paste only)

Muse's GitHub App cannot edit `.github/workflows/*`, and no change is
needed: daily already runs `30 0 * * *` (06:00 IST) and discovery
`0 */6 * * *`. If you later move fully to the Oracle scheduler, prefer
disabling the workflows in the Actions UI (above) over editing YAML.
If you ever want discovery every 12 hours instead, in
`.github/workflows/global-discovery.yml` change the line
`- cron: '0 */6 * * *'` to `- cron: '0 */12 * * *'` in the GitHub
mobile-browser editor and commit.
