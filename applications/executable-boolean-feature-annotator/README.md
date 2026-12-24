# Executable Boolean Feature Annotator for Sparse Autoencoders

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
Synthesizes and benchmarks executable Boolean predicates over token and context encodings to solve the catastrophic F1 collapse of LLM-generated sparse autoencoder feature descriptions.

## 2. Problem Statement
Natural-language LLM descriptions of sparse autoencoder (SAE) features collapse to 0.01-0.05 F1 at natural firing prevalence (10^-4), describing concepts 40-200x broader than the actual feature.

## 3. Proposed Solution
Formulate feature annotation as learning executable Boolean functions over token and context encodings to achieve precise, deterministic activation evaluations.

## 4. Key Features
- Executable Boolean predicate AST evaluation
- Token and context feature extraction
- Precision-recall and F1 benchmarking at natural prevalence
- Deterministic rule synthesis engine

## 5. Technology Stack
- Python 3.11
- Standard Library
- ML Interpretability
- Boolean Logic Synthesis

## 6. Architecture
Modular source/test layout implemented cleanly in **PYTHON**. See [ARCHITECTURE.md](./ARCHITECTURE.md) for component boundaries.

## 7. Directory Structure
- `requirements.txt`
- `vyntheryx.meta.json`
- `src/__init__.py`
- `src/app.py`
- `tests/__init__.py`
- `tests/test_app.py`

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
Use the BooleanFeatureAnnotator class in src.app to construct, evaluate, and benchmark Boolean predicates against activation traces.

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
