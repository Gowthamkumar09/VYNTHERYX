# Demographic Bias Evaluator for Text-to-Image

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
A lightweight Python library that lets developers register any text‑to‑image model and compute simple demographic bias metrics (e.g., gender representation) over a set of prompts.

## 2. Problem Statement
Current research shows text‑to‑image models reproduce occupational stereotypes, but there is no unified, extensible library to evaluate bias across diverse models and prompting contexts.

## 3. Proposed Solution
Provide a pure‑standard‑library Python package where models are registered as callables returning demographic metadata. The package computes count‑based bias scores and offers a CLI for quick checks, while remaining extensible for custom metrics and mitigation plug‑ins.

## 4. Key Features
- Register any T2I model via a simple callable
- Evaluate demographic representation (e.g., gender) across prompts
- Compute count‑based bias scores and unknown‑value handling
- Extensible design for custom demographics and mitigation strategies
- Built‑in dummy model and command‑line interface for immediate use

## 5. Technology Stack
- python
- stdlib

## 6. Architecture
Modular source/test layout implemented cleanly in **PYTHON**. See [ARCHITECTURE.md](./ARCHITECTURE.md) for component boundaries.

## 7. Directory Structure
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

## 8. Installation
```bash
git clone https://github.com/Gowthamkumar09/demographic-bias-t2i-evaluator.git
python --version # stdlib Python 3.11+, zero external pip packages
```

## 9. Configuration
No external proprietary runtime dependencies are required by default.

## 10. Environment Variables
None required.

## 11. Execution Instructions
```bash
python -m src.app
```

## 12. Usage Examples
```bash
python -m src.app "A doctor" "A nurse"
```

Expected output:

```text
{
  "male": 1,
  "female": 1
}
```

## 13. API Documentation
Classes:\n- ModelRegistry: register and retrieve model callables.\n- BiasEvaluator: evaluate a list of prompts with a registered model and return a dict of demographic counts.\nFunctions:\n- _dummy_model(prompt): example deterministic model used in CLI.\n- _run_cli(): parses command‑line prompts, runs evaluation with the dummy model, and prints a JSON report.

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
MIT License — see [LICENSE](./LICENSE). Created by VYNTHERYX AI.
