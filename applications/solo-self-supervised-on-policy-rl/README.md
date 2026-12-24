# SOLO: Self-Supervised On-Policy RL from Offline Agent Interactions

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
A lightweight Python toolkit that turns offline LLM interaction logs into self‑supervised prediction tasks, enabling on‑policy reinforcement learning without building simulators.

## 2. Problem Statement
Current on‑policy RL for LLM agents requires hand‑crafted simulators, which are costly to build and maintain. Researchers need a way to reuse existing offline interaction logs to continue training agents on‑policy.

## 3. Proposed Solution
SOLO provides utilities to load JSON‑lines trajectory logs, validates their structure, and generates self‑supervised tasks (e.g., predict the next action from a given state). The library is pure‑Python and requires no external dependencies, making it easy to integrate into existing RL pipelines.

## 4. Key Features
- Simple API to load and validate offline trajectory logs
- Random sampling of (state, next_action) pairs for self‑supervised learning
- Command‑line inspector for quick dataset sanity checks
- Zero external dependencies – pure standard‑library implementation

## 5. Technology Stack
- Python 3.11
- Standard Library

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
## OfflineTrajectoryDataset
- `__init__(path: str|Path)`: loads a JSON‑lines file where each line contains at least `state` and `action`.
- `__len__() -> int`: number of steps loaded.
- `sample_task() -> Tuple[Any, Any]`: returns a random `(state, next_action)` pair for use as a prediction target.

### CLI (`python -m src.app <path>`)
Displays the number of steps and a sample task.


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
