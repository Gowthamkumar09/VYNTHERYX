# SOLO: Self-Supervised On-Policy RL from Offline Agent Interactions

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
A lightweight pure‑Python library that turns offline interaction logs into self‑supervised prediction tasks and trains a simple on‑policy RL agent without any external dependencies.

## 2. Problem Statement
Building realistic RL environments for large‑scale policy training is a bottleneck. Existing SOLO research shows the promise of converting offline trajectories into self‑supervised tasks, but no ready‑to‑use, dependency‑free library exists for the broader RL community.

## 3. Proposed Solution
Provide a pure‑Python package that (1) loads offline trajectory logs, (2) generates self‑supervised next‑state prediction tasks, and (3) trains a simple tabular on‑policy agent using those tasks. The implementation relies only on the Python standard library, making it instantly installable and easy to extend.

## 4. Key Features
- Load generic JSON trajectory logs
- Generate self‑supervised (state, action) → next_state tasks
- Tabular Q‑learning with epsilon‑greedy on‑policy updates
- Zero external dependencies – pure stdlib
- CLI demo for quick prototyping

## 5. Technology Stack
- python
- standard library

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
## API Overview

- `class SoloTrainer`
  - `load_trajectories(data: List[Dict]) -> None`: store raw logs.
  - `generate_tasks() -> List[Tuple]`: returns (state, action, next_state) tuples.
  - `train_policy(episodes: int = 10) -> None`: runs TD updates on the generated tasks.
  - `select_action(state) -> Any`: epsilon‑greedy action selector.
  - `evaluate(start_state, steps: int = 10) -> List[Tuple]`: runs the learned policy.

All types are plain Python objects (int, str, tuple, etc.) suitable for quick experimentation.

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
