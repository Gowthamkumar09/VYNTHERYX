# ML Patch Predictor + Glimmer Judge

Problem: many daily patches fail guardrails/tests, wasting slots and free API limits.

## What runs now
1. **Dataset logging** — every daily patch attempt appends one labelled row to
   `reports/ml/patch-attempts.jsonl` (committed with the daily report).
   Numbers/categories only: provider, model, files changed, diff lines,
   executed-test-path validity, workflow/secret touches, guardrail result,
   judge score, predicted score, outcome (1 = verified commit).
   No code, prompts, or secrets are stored.
2. **Glimmer judge** — Muse Glimmer 1.5 30B (`meta-models/Muse-Glimmer-1.5-30B`)
   reviews each guardrail-passing patch via the HuggingFace router, falling
   back to OpenRouter (`OPENROUTER_GLIMMER_MODEL` slug if set, else
   `openrouter/free`, labelled non-Glimmer in logs). A hard reject
   (score < 25) on the first attempt earns one repair retry with the
   judge's reasons. The judge never ships or blocks by itself:
   guardrails + full tests decide. Opt out: `VYNTHERYX_GLIMMER_JUDGE=0`.
3. **Ordering** — the daily queue is ordered by predicted success inside
   each priority tier, so critical/security work is never starved.

## Training (honest gate)
An **ensemble** (dependency-free, in `apps/api/src/engine/patch-ml.ts`)
trains only after **200+ trainable labelled attempts** with at least 20
verified and 20 failed:
- **Logistic regression** over numeric/category/provider features.
- **Gradient-boosted decision trees** (90 trees, depth 3, logistic loss,
  Newton leaf values, deterministic row subsampling) — captures
  non-linear interactions, e.g. judge score mattering only with a valid
  executed-test path. Split-gain feature importance is recorded.
- **Hashed text embeddings** (24-dim signed feature hashing over word
  unigrams/bigrams + char trigrams of title/problem/target paths,
  L2-normalised, stored as numbers only — no raw text, no embedding API,
  no keys), plus agent-family and interaction features.
Chronological 64/16/20 train/validation/test split: the logistic↔GBDT
blend weight is chosen on validation, reported metrics are on the
untouched test split, and the model is used only if it beats the
majority-class baseline on accuracy with AUC > 0.55. Until then ordering
uses a labelled heuristic prior — not trained ML. More advanced does not
mean trained sooner: the 200-real-attempt gate is unchanged, because
training on fewer rows would be fake precision.
Model + metrics + feature importance: `reports/ml/patch-model.json`.
