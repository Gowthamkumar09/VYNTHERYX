# Security Policy

## Reporting a vulnerability

Please open a GitHub issue describing the problem, or contact the repository
owner privately through GitHub if the issue exposes credentials or private data.
Do not include real secrets, tokens, or personal data in a public issue.

## Scope

- Agents live under `agents/`; shared code is in `agents/_shared/`.
- Secrets belong in environment variables / GitHub Secrets, never in code.
- The operator API requires a token; unauthenticated metrics stay locked.

## Hardening checklist

See the Security Hardening section in [README.md](README.md).
