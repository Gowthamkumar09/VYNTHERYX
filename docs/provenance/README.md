# Provenance — who solved what

This folder separates work solved by **Meta Muse** (the assistant, pushing under the
owner's GitHub identity) from work solved by the **VYNTHERYX agents/bot** (commits
authored `VYNTRIX AI` / `VYNTHERYX AI`), so neither side gets fake credit.

- [MUSE-SOLVED.md](MUSE-SOLVED.md) — issues/work solved by Meta Muse.
- [VYNTHERYX-SOLVED.md](VYNTHERYX-SOLVED.md) — issues/work solved by the VYNTHERYX bot.

## How classification was done (audit 2026-12-31)

Every closed issue was checked against its evidence comment and the fixing commit's
author. Bot commits carry the bot identity. Muse pushes appear under the owner's
login, so an owner-authored commit alone does **not** prove Muse did it — those are
marked **Human/other/unknown** unless session records prove Muse shipped it.
Duplicate / not-applicable / not-reproducible closures are triage, not solving; the
underlying fix keeps its own credit. Shared means both sides materially contributed.
This is a provenance record only: Muse is not a GitHub contributor/co-author here.

## Complete closed-issue index (48 closed, none omitted)

Counts: VYNTHERYX bot 25, Meta Muse 3, Shared 3,
Human/other/unknown 17. Open issues are not listed as solved.

| Issue | Title | Solved by | Evidence |
|---|---|---|---|
| [#1](https://github.com/Gowthamkumar09/VYNTHERYX/issues/1) | [FEATURE] Autonomous Daily Engineering, GitHub Ecosystem & 12-Bot Architecture | VYNTHERYX agents/bot | bot commit d1498e3 |
| [#2](https://github.com/Gowthamkumar09/VYNTHERYX/issues/2) | Fix cross-platform child_process spawn EINVAL failure during test and command execution | VYNTHERYX agents/bot | bot commit f2d30bc |
| [#3](https://github.com/Gowthamkumar09/VYNTHERYX/issues/3) | Enforce input validation and safe credential handling in GitHub control and ecosystem routes | Human/other/unknown | owner-authored commit 68e24a6; author field cannot split owner/Muse/other tool |
| [#4](https://github.com/Gowthamkumar09/VYNTHERYX/issues/4) | [FEATURE] Consolidate 25 Modular Agents into VYNTRIX Monorepo & Add Global Problem Discovery | VYNTHERYX agents/bot | bot commits a30ccc7, 6b29e7d |
| [#5](https://github.com/Gowthamkumar09/VYNTHERYX/issues/5) | [FEATURE] Consolidate 25 Modular Agents into VYNTRIX Monorepo & Add Global Problem Discovery | VYNTHERYX agents/bot | bot commit 9b546b6 (duplicate of #4) |
| [#6](https://github.com/Gowthamkumar09/VYNTHERYX/issues/6) | Add strict input validation for CLI arguments | VYNTHERYX agents/bot | bot commit cbe15a0 |
| [#7](https://github.com/Gowthamkumar09/VYNTHERYX/issues/7) | Sanitize and protect credentials in backend‑agent | VYNTHERYX agents/bot | bot commit 385fb81 |
| [#8](https://github.com/Gowthamkumar09/VYNTHERYX/issues/8) | Validate manifest JSON schema on load | Shared | bot commit 2278753 + external contributor Ashish Dhillon PR #12 commit 337ae1e |
| [#9](https://github.com/Gowthamkumar09/VYNTHERYX/issues/9) | Cache expensive file reads in AI/ML engineer agent | VYNTHERYX agents/bot | bot commit 662dac1 |
| [#10](https://github.com/Gowthamkumar09/VYNTHERYX/issues/10) | Add unit tests for handling malformed user prompts in C++ engineer | VYNTHERYX agents/bot | bot commit 2cecb74 |
| [#11](https://github.com/Gowthamkumar09/VYNTHERYX/issues/11) | Enforce safe execution of external commands in C engineer | Human/other/unknown | closed as duplicate of #14; underlying fix owner-authored 8f45f9c, triage author not provable from login |
| [#13](https://github.com/Gowthamkumar09/VYNTHERYX/issues/13) | Sanitize and protect credential handling in GitHub integration routes | Human/other/unknown | owner-authored commit 8f45f9c; cannot split owner/Muse/other tool |
| [#14](https://github.com/Gowthamkumar09/VYNTHERYX/issues/14) | Secure external command execution in C Engineer agent | Human/other/unknown | owner-authored commit 8f45f9c; cannot split owner/Muse/other tool |
| [#15](https://github.com/Gowthamkumar09/VYNTHERYX/issues/15) | Cache parsed manifest files to improve agent startup performance | VYNTHERYX agents/bot | bot commit 67a238a |
| [#16](https://github.com/Gowthamkumar09/VYNTHERYX/issues/16) | Add rate limiting to backend-agent external API calls | VYNTHERYX agents/bot | bot commit 877ce7a |
| [#17](https://github.com/Gowthamkumar09/VYNTHERYX/issues/17) | Add robust unit tests for edge cases in C++ engineer agent | VYNTHERYX agents/bot | bot commit d4bdd91 |
| [#18](https://github.com/Gowthamkumar09/VYNTHERYX/issues/18) | Implement rigorous manifest validation for AI-ML engineer agent | Human/other/unknown | closed as duplicate of #8; underlying work shared bot/external, triage author not provable |
| [#19](https://github.com/Gowthamkumar09/VYNTHERYX/issues/19) | Enforce strict CLI argument validation for all agents | VYNTHERYX agents/bot | bot commit 1bfc0f2 |
| [#20](https://github.com/Gowthamkumar09/VYNTHERYX/issues/20) | Enforce manifest JSON schema validation for AI‑ML Engineer agent | VYNTHERYX agents/bot | bot commit 95a1a24 |
| [#21](https://github.com/Gowthamkumar09/VYNTHERYX/issues/21) | Cache manifest loading in AI‑ML Engineer to improve performance | VYNTHERYX agents/bot | bot commit 4bbe229 |
| [#22](https://github.com/Gowthamkumar09/VYNTHERYX/issues/22) | Document security hardening steps for all agents in README | VYNTHERYX agents/bot | bot commit 3dc4e41 |
| [#23](https://github.com/Gowthamkumar09/VYNTHERYX/issues/23) | Enforce strict CLI argument validation across all agents | Human/other/unknown | closed as duplicate of #6 (bot-solved); triage author not provable |
| [#24](https://github.com/Gowthamkumar09/VYNTHERYX/issues/24) | Enforce strict CLI argument validation in C Engineer | Human/other/unknown | closed as duplicate of #6 (bot-solved); triage author not provable |
| [#25](https://github.com/Gowthamkumar09/VYNTHERYX/issues/25) | Sanitize external command execution in C++ Engineer | Human/other/unknown | closed not applicable (no command execution surface); triage author not provable |
| [#26](https://github.com/Gowthamkumar09/VYNTHERYX/issues/26) | Secure credential handling in Backend Agent GitHub integration routes | VYNTHERYX agents/bot | bot commit 0e57d24 |
| [#27](https://github.com/Gowthamkumar09/VYNTHERYX/issues/27) | Implement manifest JSON schema validation for Backend Agent | Human/other/unknown | closed as duplicate of #8; triage author not provable |
| [#28](https://github.com/Gowthamkumar09/VYNTHERYX/issues/28) | Cache manifest parsing in AI-ML Engineer for performance | VYNTHERYX agents/bot | bot commit c4c9044 |
| [#29](https://github.com/Gowthamkumar09/VYNTHERYX/issues/29) | Add strict manifest JSON schema validation for AI‑ML Engineer agent | Human/other/unknown | closed as duplicate of #8; triage author not provable |
| [#30](https://github.com/Gowthamkumar09/VYNTHERYX/issues/30) | Cache parsed manifest in AI‑ML Engineer to improve startup performance | Human/other/unknown | closed as duplicate of #28 (bot-solved); triage author not provable |
| [#33](https://github.com/Gowthamkumar09/VYNTHERYX/issues/33) | Enforce strict CLI argument validation across AI-ML engineer agent | VYNTHERYX agents/bot | bot commit bb5d507 |
| [#34](https://github.com/Gowthamkumar09/VYNTHERYX/issues/34) | Enforce strict input validation in Database Engineer agent | VYNTHERYX agents/bot | bot commit 9630e40 |
| [#35](https://github.com/Gowthamkumar09/VYNTHERYX/issues/35) | Implement strict CLI argument validation in shared CLI module | VYNTHERYX agents/bot | bot commit c438a16 |
| [#36](https://github.com/Gowthamkumar09/VYNTHERYX/issues/36) | Enforce strict CLI argument validation in shared CLI module | VYNTHERYX agents/bot | duplicate of #35, bot commit c438a16 |
| [#37](https://github.com/Gowthamkumar09/VYNTHERYX/issues/37) | Validate manifest JSON against schema on load for all agents | VYNTHERYX agents/bot | bot commit 3ba1cf2 |
| [#38](https://github.com/Gowthamkumar09/VYNTHERYX/issues/38) | Reduce redundant file reads in shared CLI module | Human/other/unknown | closed not reproducible; triage author not provable |
| [#39](https://github.com/Gowthamkumar09/VYNTHERYX/issues/39) | Add integration test for AI‑ML manifest caching across process restarts | VYNTHERYX agents/bot | bot commit 1b936b9 |
| [#40](https://github.com/Gowthamkumar09/VYNTHERYX/issues/40) | Add comprehensive unit tests for shared CLI argument parsing | Human/other/unknown | verified-done closure; underlying tests not attributable to one author from login alone |
| [#42](https://github.com/Gowthamkumar09/VYNTHERYX/issues/42) | Add robust handling for corrupted manifest cache in AI‑ML Engineer | VYNTHERYX agents/bot | bot commit 635a71b |
| [#43](https://github.com/Gowthamkumar09/VYNTHERYX/issues/43) | Sanitize error output in shared CLI to prevent credential leakage | VYNTHERYX agents/bot | bot commit 81d9494 |
| [#44](https://github.com/Gowthamkumar09/VYNTHERYX/issues/44) | Add unit tests for C++ Engineer agent compilation failure handling | Human/other/unknown | closed not applicable (no compiler invoked); triage author not provable |
| [#46](https://github.com/Gowthamkumar09/VYNTHERYX/issues/46) | Reject unknown CLI flags in shared CLI parser | Human/other/unknown | verified-done closure, duplicate of bot-solved #6; triage author not provable |
| [#47](https://github.com/Gowthamkumar09/VYNTHERYX/issues/47) | Sanitize source file paths in C Engineer to prevent command injection | Human/other/unknown | verified-done closure; underlying safe-exec owner-authored 8f45f9c, not provable |
| [#48](https://github.com/Gowthamkumar09/VYNTHERYX/issues/48) | Add comprehensive unit tests for manifest validation utility | Meta Muse | tests already existed; Muse verified and closed completed 2026-12-30, removed stale good-first-issue |
| [#49](https://github.com/Gowthamkumar09/VYNTHERYX/issues/49) | Enforce strict JWT format validation in tokenValidator middleware and add edge‑case unit tests | Human/other/unknown | closed not applicable (no JWT in API); triage author not provable |
| [#50](https://github.com/Gowthamkumar09/VYNTHERYX/issues/50) | [Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect | Shared | bot fake-closed twice (824c845, da61a3d, dead CSS 0979e1e); Muse shipped approved hero d765a26, owner screenshot-approved |
| [#51](https://github.com/Gowthamkumar09/VYNTHERYX/issues/51) | [Mission] Find duplicate code and remove safely | Shared | bot shipped scanner 3259b08 but truncated/invalid; Muse completed it 7428ac1 + syntax-check gate |
| [#54](https://github.com/Gowthamkumar09/VYNTHERYX/issues/54) | Add structured logging with correlation IDs across shared modules | Meta Muse | Muse implemented structured logging 224771d after fake-close correction |
| [#56](https://github.com/Gowthamkumar09/VYNTHERYX/issues/56) | [Mission] Add structured logging issue #54 | Meta Muse | fake-closed 2026-12-30 with no code/commit; Muse reopened, implemented 224771d, closed with evidence |

## Rules going forward

1. A closed issue needs a fixing commit + passing tests before anyone claims it.
2. Bot work is credited to VYNTHERYX only when the bot commit itself is the fix.
3. Muse work is credited here, never as a GitHub contributor/co-author trailer.
4. Owner-authored commits with no session record stay unknown — no guessing.
