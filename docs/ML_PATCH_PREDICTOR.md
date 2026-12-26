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
Logistic regression (dependency-free, in `apps/api/src/engine/patch-ml.ts`)
trains only after **200+ trainable labelled attempts** with at least 20
verified and 20 failed. Time-based 80/20 split; the model is used only if
it beats the majority-class baseline on accuracy with AUC > 0.55.
Until then ordering uses a labelled heuristic prior — not trained ML.
Model + metrics: `reports/ml/patch-model.json`.
