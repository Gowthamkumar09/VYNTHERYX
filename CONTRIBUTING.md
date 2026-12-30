# Contributing to VYNTHERYX

Thanks for helping. **VYNTHERYX** is a 25-agent autonomous AI software
engineering organisation: agents find real problems, write a small fix, test
it, and only call it done when there is mechanical proof.

You do **not** need to understand the whole system to contribute. Pick one
small issue, make one small change, prove it with tests, open one PR.

---

## 1. Start here (5 minutes)

### Good first issues

These are tests-only, safe for newcomers, and already scoped:

- [#48 — Add comprehensive unit tests for manifest validation utility](https://github.com/Gowthamkumar09/VYNTHERYX/issues/48)
  (`good first issue` · `help wanted` · `testing`)
- [#41 — Add edge-case unit tests for C Engineer agent CLI](https://github.com/Gowthamkumar09/VYNTHERYX/issues/41)
  (`good first issue` · `help wanted` · `testing`)

All starter issues:
<https://github.com/Gowthamkumar09/VYNTHERYX/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22>

**Before you start:** comment on the issue, e.g. “I’d like to take this.”
That stops two people doing the same work. If nobody replies in a few days,
go ahead anyway and link the issue in your PR.

### Other easy ways to help

- Report a bug with exact reproduction steps (see §7).
- Improve docs, examples, or screenshots.
- Add a missing test for an agent checker in `agents/`.
- Review an open PR and say what you tested.

---

## 2. Set up locally

You need **Node.js 20+** and **npm**. No API key is needed to run the tests.

```bash
# 1. Fork the repo on GitHub, then clone YOUR fork
git clone https://github.com/<your-username>/VYNTHERYX.git
cd VYNTHERYX

# 2. Install dependencies (npm workspaces: packages/* and apps/*)
npm install

# 3. Optional: local config. Only needed to run the API/web app,
#    NOT needed for tests. Never commit .env.
cp .env.example .env
```

Optional — run the app locally:

```bash
npm run dev:api    # API only
npm run dev:web    # web UI only
npm run build      # build shared + api + web
```

Provider keys (Groq, Gemini, …) go **only** in your local `.env`.
Never paste a key, token, or secret into code, an issue, a PR, or a commit.
If you ever commit one by mistake, tell the maintainer immediately so it can
be rotated — deleting it in a later commit is not enough.

---

## 3. Make your change

```bash
git checkout -b fix/short-description   # e.g. fix/manifest-tests
```

Rules that keep PRs mergeable:

- **One issue, one PR, one small change.** Small focused PRs get reviewed and
  merged; giant rewrites get closed.
- **Fix the problem, not the neighbourhood.** Do not reformat unrelated
  files, rename things “while you’re there”, or rewrite a whole module.
- **Match the existing style** of the file you touch.
- **Docs must match code.** If your change alters behaviour, update the
  README/docs in the same PR. Never claim a feature works if you did not run it.
- **No secrets, ever** — in code, tests, fixtures, screenshots, or logs.
- **Do not edit `.github/workflows/`** unless the issue explicitly asks for
  it. Workflow changes need maintainer review.
- **Do not weaken guardrails** (tests, diff caps, security checks, auth) to
  make a change pass. If a guardrail blocks you, say so in the PR — that is
  useful information, not a failure.

### Where things live

| Path | What it is |
| --- | --- |
| `agents/` | The 25 specialist agents and their checkers/tests |
| `agents/_shared/` | Shared agent utilities (manifest validation, loader, CLI) |
| `apps/api/` | API server |
| `apps/web/` | Web UI (Command Center, Mission Control, …) |
| `packages/` | Shared packages |
| `scripts/` | Repo tooling, e.g. the agent test runner |
| `docs/` | Design docs and honest v1 limits |
| `reports/` | Daily engineering reports (append-only; do not edit history) |

---

## 4. Prove it: test commands

Run these **before** opening your PR and paste the result summary in the PR:

```bash
npm test            # API tests + all agent suites + web tests
npm run typecheck   # TypeScript: shared + api + web
npm run build       # required if you touched apps/ or packages/
```

Useful narrower runs while you work:

```bash
node scripts/run-agent-tests.mjs          # agent suites only
node --test apps/web/test/*.test.mjs      # web tests only
node --test agents/_shared/test/*.test.mjs  # one area, adjust the path
```

### What “done” means here

This project was bitten by **fake-done**: an agent closed an issue with a
mock test, then with a fake landing page, then with CSS in a file nothing
imports. So “done” is mechanical, not an opinion:

1. A real diff exists and is small.
2. Tests that actually import/execute the changed code pass.
3. Typecheck passes.
4. The build produces a real artifact (for app/package changes).
5. For visual changes, a human approves a screenshot of the real page.

A test that does not import the code it claims to test proves nothing and
will be rejected. When you add a test, make sure it **fails before** your
fix and **passes after** — say so in the PR.

---

## 5. Open the pull request

```bash
git add <files you changed>
git commit -m "fix: short clear description"
git push origin fix/short-description
```

Then open a PR against `main` on
<https://github.com/Gowthamkumar09/VYNTHERYX> and include:

```markdown
## Problem
What was wrong? Link the issue: Fixes #48

## Fix
What did you change, in 2–3 lines?

## Proof
- npm test: pass (paste the summary line)
- npm run typecheck: pass
- New test fails before / passes after: yes
- Screenshot attached (visual changes only): yes/no
```

- Link the issue (`Fixes #48`) so it closes automatically on merge.
- Keep the PR description honest: name anything you did **not** test.
- AI-assisted code is welcome, but **you** must have run and understood it.
  Be ready to explain Problem → Why → Fix → Proof in review.
- CI must be green. If CI fails for a reason unrelated to your change, say
  so in a comment instead of pushing random fixes.

---

## 6. Review and merge

- A maintainer reviews for: correctness, small diff, real tests, no secrets,
  docs matching code.
- Expect change requests — they are normal, not rejection. Push fixes to the
  same branch; do not open a second PR for the same issue.
- Do not open duplicate PRs for the same fix, and check open PRs before
  starting so you do not redo someone else’s work.
- Once merged, you are a contributor. Thank you. 🎉

---

## 7. Reporting bugs

Open an issue at <https://github.com/Gowthamkumar09/VYNTHERYX/issues/new>
with:

1. **What happened** — one clear sentence.
2. **What you expected.**
3. **Exact steps to reproduce** — commands, page, clicks.
4. **Evidence** — error text, log lines, or a screenshot.
   **Remove any keys/tokens before posting.**
5. **Environment** — OS, Node version (`node --version`), browser if UI.

Security problems (auth bypass, leaked secrets, unauthorised access):
do **not** post exploit details or secret values publicly. Open an issue
saying only “security issue, please contact me” with a way to reach you, or
contact the maintainer directly.

---

## 8. Hard rules (non-negotiable)

- ❌ No secrets in code, issues, PRs, commits, or screenshots.
- ❌ No fake-done: no mock-only tests, no dead code claimed as a feature,
  no closing issues without verified proof.
- ❌ No weakening auth, guardrails, or security checks to make things pass.
- ❌ No duplicate/spam PRs; quality over quantity.
- ❌ No crediting tools or people as GitHub contributors/co-authors without
  the maintainer’s explicit say-so.
- ✅ Small, tested, honest changes. That is the whole bar.

Questions? Comment on the issue you want to work on — that is the fastest
way to get an answer in context.
