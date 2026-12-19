# VYNTRIX Security Architecture

## Credential & Token Storage
- All AI provider API keys and `GITHUB_TOKEN` credentials are encrypted at rest inside SQLite (`provider_configs` and `workspace_settings`) using **AES-256-GCM** (`SecretVault`, `apps/api/src/security/vault.ts`).
- The 32-byte master encryption key is stored locally in `data/.vyntrix.key` (`0600` file mode) and excluded from Git via `.gitignore`.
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
