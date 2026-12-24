# SOLO: Self-Supervised On-Policy RL from Offline Agent Interactions Architecture

- **Language:** python
- **Modules:**
  - `requirements.txt`
  - `src/__init__.py`
  - `src/app.py`
  - `tests/__init__.py`
  - `tests/test_app.py`
  - `vyntheryx.meta.json`

SOLO provides utilities to load JSON‑lines trajectory logs, validates their structure, and generates self‑supervised tasks (e.g., predict the next action from a given state). The library is pure‑Python and requires no external dependencies, making it easy to integrate into existing RL pipelines.
