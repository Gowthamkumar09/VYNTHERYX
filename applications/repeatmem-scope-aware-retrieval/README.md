# RepeatMem: Scope-Aware Retrieval SDK

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
A lightweight Python SDK that enables scope‑aware retrieval from an in‑memory store, giving developers a simple API to add items with a scope tag and query for all items that belong to a given scope. It balances coverage and compute by avoiding full‑scan of unrelated scopes.

## 2. Problem Statement
Long‑horizon LLM agents need to retrieve evidence that falls within a query‑defined scope. Existing approaches either scan the entire memory (expensive) or risk dropping relevant items when using cascaded or iterative retrieval.

## 3. Proposed Solution
Provide a thin SDK that stores items with explicit scope tags and retrieves only matching scopes, guaranteeing coverage for the requested scope while keeping compute linear in the number of items of that scope.

## 4. Key Features
- Add items with an explicit scope tag
- Query for all items belonging to a specific scope
- Pure standard‑library implementation
- Simple command‑line demo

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
git clone https://github.com/Gowthamkumar09/repeatmem-scope-aware-retrieval.git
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
python -m src.app
```

Expected output:

```text
Scope 'project-alpha' items: ['Design doc', 'Initial prototype']
```

## 13. API Documentation
class RepeatMem:
    def __init__(self):
        """Create an empty in‑memory store."""
    def add_item(self, scope: str, content: str) -> None:
        """Add a piece of content under the given scope. Raises TypeError if arguments are not strings."""
    def query(self, scope: str) -> list[str]:
        """Return a list of all contents whose scope exactly matches the provided scope. Returns an empty list if none match."""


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
