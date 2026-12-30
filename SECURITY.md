# Security Policy

## Reporting a vulnerability

Report vulnerabilities privately to the repository owner through GitHub
(Security tab → Report a vulnerability, if enabled) — do not open a public
issue with exploit details, credentials, or private data. A public issue is
fine only for a general hardening suggestion with no exploit path.

## Scope

- Agents live under `agents/`; shared code is in `agents/_shared/`.
- Secrets belong in environment variables / GitHub Secrets, never in code.
- The operator API requires a token; public visitors get read-only metrics only.

## Hardening checklist

See the Security Hardening section in [README.md](README.md).
