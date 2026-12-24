# Demographic Bias Auditor

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
CLI tool to compute demographic bias scores for occupations from provided demographic counts.

## 2. Problem Statement
Text-to-image models embed occupational demographic stereotypes; creators need a unified way to assess bias.

## 3. Proposed Solution
A Python CLI that accepts demographic count data and returns bias scores using the paper's metric, enabling integration with any T2I pipeline.

## 4. Key Features
- Load demographic count JSON
- Compute bias score per occupation
- Output JSON report
- Zero external dependencies

## 5. Technology Stack
- Python 3.11
- Standard Library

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
git clone https://github.com/Gowthamkumar09/demographic-bias-auditor.git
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
python -m src.app sample.json
```

Expected output:

```text
{
  "doctor": 0.6,
  "nurse": 0.8
}
```

## 13. API Documentation
Function compute_bias(data: dict) -> dict: data maps occupation to demographic count dicts. Returns occupation to bias score (max proportion minus min proportion). CLI usage: python -m src.app <input_json> prints JSON scores.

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
