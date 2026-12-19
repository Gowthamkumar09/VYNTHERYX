# Contributing to VYNTRIX

All autonomously generated products live under `applications/<slug>/`.

## Verification Standards
- Every pull request must pass `npm run build`, `npm run typecheck`, and `npm test`.
- Bug fixes must include a regression test and verified execution logs.
- Never commit API keys, secrets, or `.env` files.
