# StrideKV SDK Architecture

- **Language:** python
- **Modules:**
  - `ARCHITECTURE.md`
  - `CONTRIBUTING.md`
  - `LICENSE`
  - `README.md`
  - `SECURITY.md`
  - `requirements.txt`
  - `src/__init__.py`
  - `src/app.py`
  - `tests/__init__.py`
  - `tests/test_app.py`
  - `vyntheryx.meta.json`

Provide a pure‑Python SDK that keeps the full KV cache in CPU memory and maintains a small simulated GPU‑resident working set. The SDK decides whether to reuse an existing entry based on a simple distance heuristic, loading new entries only when necessary.
