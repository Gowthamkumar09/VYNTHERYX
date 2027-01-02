# VYNTHERYX Security Architecture

## Credential & Token Storage
- All AI provider API keys and `GITHUB_TOKEN` credentials are encrypted at rest inside SQLite (`provider_configs` and `workspace_settings`) using **AES-256-GCM** (`SecretVault`, `apps/api/src/security/vault.ts`).
- The 32-byte master encryption key is stored locally in `data/.vyntheryx.key` (`0600` file mode) and excluded from Git via `.gitignore`.
- Frontend responses only ever receive masked key previews (e.g., `AIza••••7890`) and never plaintext secrets.

## Execution & Network Guardrails
- **Math Evaluation:** `calculator_eval` uses a dedicated recursive-descent parser (`safeEvaluateMath`) with zero `eval` or `Function` execution.
- **SSRF Protection:** every server-side fetch of a caller/operator URL (`web_fetch`, deploy webhooks, research agent) goes through the shared gate (`apps/api/src/security/ssrf.ts`, `agents/_shared/ssrf.mjs`): HTTP/HTTPS only, no embedded credentials, literal private/loopback/link-local/reserved IPv4+IPv6 (incl. IPv4-mapped) rejected, DNS resolution checked (every address must be public), redirects revalidated per hop (max 3), response body capped while streaming (1 MiB web_fetch/research, 8-64 KiB webhooks). The default `fetchPublicUrl` path pins the connection to the validated addresses (custom `lookup`, no socket pooling, hostname kept for Host header + TLS SNI/cert verification), so a DNS-rebinding answer on a second lookup is never dialled; each redirect hop is resolved/validated/pinned afresh. The failure-alert webhook, research agent (`agents/_shared/ssrf.mjs`) and generated-agent template (`bot-publisher.ts`) use the same pinned transport. Residual: an injected `fetchFn` (tests only) re-resolves. IPv4-mapped/compatible IPv6 is judged by the embedded IPv4 in dotted or hexadecimal spelling (e.g. `::ffff:7f00:1` = 127.0.0.1 is rejected).
- **Preview port reservation:** generated-app previews reserve their port and count toward the 3-preview limit synchronously at `startApp` (pending launches included, same-app starts deduped), releasing on failure/stop/exit; `stopAll` SIGTERMs each process group with SIGKILL escalation and clears expiry timers.
- **Child-process env allowlist:** generated apps, their tests, agent verify suites, bot blueprints and daily-engine verification run with `buildChildEnv()` (`apps/api/src/security/child-env.ts`) — only PATH/HOME/locale/toolchain variables pass; provider keys, GitHub PATs, the operator token and `NODE_OPTIONS` never reach generated code. Regression-tested with a canary secret.
- **Path Traversal Prevention:** Application Factory and Bug Repair file writes validate `path.resolve(...)` against the target application root directory.
- **Atomic Repair Rollback:** Unverified code patches that fail `node --check` or `node --test` are automatically rolled back before any commit can happen.

## GitHub Automation Safety
- Never force-pushes (`--force` is never invoked).
- Never deletes repositories automatically.
- Blocks commits if secret patterns (`AIza...`, `sk-...`, `ghp_...`, `github_pat_...`, private key blocks) are detected in staged changes.
- Automated changes use isolated verification before committing and reference verified GitHub Issues.

## API Authentication & CORS
- Public read-only GETs are allowlisted; every write/control route and sensitive GET requires the operator token (`Authorization: Bearer …`, constant-time comparison) or a valid operator session cookie when `VYNTHERYX_API_TOKEN` is set.
- If `VYNTHERYX_API_TOKEN` is **not** set, the API accepts loopback requests only (`127.0.0.1` / `::1`) and rejects everyone else with HTTP 401 — a public deployment without a token fails closed instead of exposing GitHub commit/push routes. Local development on `127.0.0.1` keeps working with no token.
- The web UI exchanges the token once (`POST /api/v1/auth/session`) for a signed, expiring (30-day), stateless session cookie (`HttpOnly; SameSite=Strict; Path=/; Secure` in production) — the cookie is never the raw token, unlock is once per device and survives refresh/browser restart/host redeploy, logout revokes in-process and clears the cookie, and rotating the operator token invalidates every session. Only logout, clearing site data, 30-day expiry or token rotation asks for the token again. Cookie writes also need the `X-VYNTHERYX-Operator: 1` CSRF header. Failed logins are rate-limited (10/15min/IP); API reads/writes are rate-limited per IP (1200/240 per min) with `429` + `Retry-After`.
- Security headers on every response: CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy` (camera/mic/geolocation/payment/usb off), and HSTS in production.
- CORS is an allowlist (`VYNTHERYX_CORS_ORIGINS`, comma-separated), defaulting to local dev origins (`127.0.0.1`/`localhost` on ports 4310 and 5173). It is never `origin: true`.

## Input Validation & Secret Redaction (issue #3)
- GitHub owner, repository, `owner/repo` full names, branch names, and repository-relative file paths are validated against strict allowlists in `apps/api/src/security/validation.ts` before any git or GitHub API operation. Traversal segments (`..`), absolute paths, backslashes, and null bytes are rejected with HTTP 400.
- Error responses and git/GitHub error messages pass through `redactSecrets()`, which strips Authorization headers, GitHub tokens (`ghp_…`, `github_pat_…`, …), AI provider keys, URL-embedded credentials, and exact configured token values.

## AI Provider Privacy (Groq preferred)
- **Groq is the preferred free provider.** When `GROQ_API_KEY` is set (local `.env` or GitHub repository secret `GROQ_API_KEY`), VYNTHERYX resolves it first and calls Groq's OpenAI-compatible endpoint (`https://api.groq.com/openai/v1`, default model `openai/gpt-oss-120b`, overridable via `GROQ_MODEL` / `GROQ_BASE_URL`). Groq states it does not train on API inputs/outputs, does not retain inference data by default, and offers Zero Data Retention — enable ZDR in the Groq console (Data Controls) for the strongest setting.
- **Gemini free tier is different:** Google's terms say unpaid-tier content is used to improve its products and may be read by human reviewers; the paid tier is excluded from product improvement. Prefer Groq (or paid Gemini) for private code, and never send secrets or personal data to any provider.
- Provider keys belong only in `.env` (git-ignored) or GitHub Actions secrets — never in code, commits, issues, or chat. Groq keys (`gsk_…`) are covered by `redactSecrets()`.

## Publishing & supply chain
- Generated-app repo publishing requires operator approval by default (`VYNTHERYX_PUBLISH_APPROVED_SLUGS`); only `VYNTHERYX_PUBLISH_REQUIRE_APPROVAL=0` opts out. Unapproved slugs are skipped before any GitHub API call.
- `.github/dependabot.yml` (npm + GitHub Actions, weekly) and `.github/CODEOWNERS` are in repo; Dependabot alerts/secret scanning/branch protection remain owner settings.
