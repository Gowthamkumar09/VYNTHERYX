# Ask Twice Scoring SDK

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
Python SDK for bidirectional cross‑encoder faithfulness scoring.

## 2. Problem Statement
No public SDK/API to compute bidirectional cross‑encoder faithfulness score at scale.

## 3. Proposed Solution
Provide a pure‑stdlib Python package with a scoring function and an optional FastAPI wrapper for easy integration.

## 4. Key Features
- Bidirectional scoring
- FastAPI endpoint
- Zero external deps
- Simple CLI

## 5. Technology Stack
- python
- fastapi
- unittest

## 6. Architecture
Modular source/test layout implemented cleanly in **PYTHON**. See [ARCHITECTURE.md](./ARCHITECTURE.md) for component boundaries.

## 7. Directory Structure
- `requirements.txt`
- `src/__init__.py`
- `src/app.py`
- `tests/__init__.py`
- `tests/test_app.py`
- `vyntheryx.meta.json`

## 8. Installation
```bash
python --version # stdlib Python 3.11+, zero external pip packages
```

## 9. Configuration
No external proprietary runtime dependencies are required by default.

## 10. Environment Variables
- `PORT` (optional for HTTP services, default `3000`)
- `HOST` (optional for HTTP services, default `127.0.0.1`)

## 11. Execution Instructions
```bash
python -m src.app
```

## 12. Usage Examples
Run the executable command above or inspect source entrypoints listed in Directory Structure.

## 13. API Documentation
score(question:str,evidence:str)->float returns a 0‑1 faithfulness score. FastAPI POST /score expects JSON {"question":...,"evidence":...} and returns {"score":...}.

## 14. Testing Instructions
```bash
python -m unittest discover -s tests -v
```

## 15. Screenshots & Demo Verification
Build and test logs are captured directly in the VYNTHERYX Control Center upon verification.

## 16. Security Considerations
Inputs are validated at entry boundaries, no hardcoded secrets are stored, and tests verify failure paths. See [SECURITY.md](./SECURITY.md).

## 17. Known Limitations
Standalone single-node local workspace module unless paired with external cloud deployment credentials.

## 18. Future Improvements
- Extended benchmark coverage and automated release packaging via VYNTHERYX Continuous Maintenance.

## 19. Contribution Guidelines
See [CONTRIBUTING.md](./CONTRIBUTING.md) and open Pull Requests verified with automated checks.

## 20. License
MIT License — Created by VYNTHERYX AI.
