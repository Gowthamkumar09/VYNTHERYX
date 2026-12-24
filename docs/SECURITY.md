# VYNTHERYX Security Architecture

## Credential & Token Storage
- All AI provider API keys and `GITHUB_TOKEN` credentials are encrypted at rest inside SQLite (`provider_configs` and `workspace_settings`) using **AES-256-GCM** (`SecretVault`, `apps/api/src/security/vault.ts`).
- The 32-byte master encryption key is stored locally in `data/.vyntheryx.key` (`0600` file mode) and excluded from Git via `.gitignore`.
- Frontend responses only ever receive masked key previews (e.g., `AIza••••7890`) and never plaintext secrets.

## Execution & Network Guardrails
- **Math Evaluation:** `calculator_eval` uses a dedicated recursive-descent parser (`safeEvaluateMath`) with zero `eval` or `Function` execution.
- **SSRF Protection:** `web_fetch` validates HTTP/HTTPS schemes and explicitly rejects loopback (`127.0.0.1`, `localhost`, `::1`) and private RFC1918/link-local IPv4 ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`).
- **Path Traversal Prevention:** Application Factory and Bug Repair file writes validate `path.resolve(...)` against the target application root directory.
- **Atomic Repair Rollback:** Unverified code patches that fail `node --check` or `node --test` are automatically rolled back before any commit can happen.

## GitHub Automation Safety
- Never force-pushes (`--force` is never invoked).
- Never deletes repositories automatically.
- Blocks commits if secret patterns (`AIza...`, `sk-...`, `ghp_...`, `github_pat_...`, private key blocks) are detected in staged changes.
- Automated changes use isolated verification before committing and reference verified GitHub Issues.

## API Authentication & CORS
- Every `/api/v1/*` route except `GET /api/v1/health` requires `Authorization: Bearer <VYNTHERYX_API_TOKEN>` when `VYNTHERYX_API_TOKEN` is set (constant-time comparison).
- If `VYNTHERYX_API_TOKEN` is **not** set, the API accepts loopback requests only (`127.0.0.1` / `::1`) and rejects everyone else with HTTP 401 — a public deployment without a token fails closed instead of exposing GitHub commit/push routes. Local development on `127.0.0.1` keeps working with no token.
- The web UI sends the token from `localStorage` key `vyntheryx_api_token` when present.
- CORS is an allowlist (`VYNTHERYX_CORS_ORIGINS`, comma-separated), defaulting to local dev origins (`127.0.0.1`/`localhost` on ports 4310 and 5173). It is never `origin: true`.

## Input Validation & Secret Redaction (issue #3)
- GitHub owner, repository, `owner/repo` full names, branch names, and repository-relative file paths are validated against strict allowlists in `apps/api/src/security/validation.ts` before any git or GitHub API operation. Traversal segments (`..`), absolute paths, backslashes, and null bytes are rejected with HTTP 400.
- Error responses and git/GitHub error messages pass through `redactSecrets()`, which strips Authorization headers, GitHub tokens (`ghp_…`, `github_pat_…`, …), AI provider keys, URL-embedded credentials, and exact configured token values.

## AI Provider Privacy (Groq preferred)
- **Groq is the preferred free provider.** When `GROQ_API_KEY` is set (local `.env` or GitHub repository secret `GROQ_API_KEY`), VYNTHERYX resolves it first and calls Groq's OpenAI-compatible endpoint (`https://api.groq.com/openai/v1`, default model `openai/gpt-oss-120b`, overridable via `GROQ_MODEL` / `GROQ_BASE_URL`). Groq states it does not train on API inputs/outputs, does not retain inference data by default, and offers Zero Data Retention — enable ZDR in the Groq console (Data Controls) for the strongest setting.
- **Gemini free tier is different:** Google's terms say unpaid-tier content is used to improve its products and may be read by human reviewers; the paid tier is excluded from product improvement. Prefer Groq (or paid Gemini) for private code, and never send secrets or personal data to any provider.
- Provider keys belong only in `.env` (git-ignored) or GitHub Actions secrets — never in code, commits, issues, or chat. Groq keys (`gsk_…`) are covered by `redactSecrets()`.
