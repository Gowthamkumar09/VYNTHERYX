# WebsiteBench Developer Tool

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

## 1. Project Description
A stdlib‑only Python library that fetches a page, extracts a simple UI component tree, and emits placeholder code – addressing the WebsiteBench benchmark gap.

## 2. Problem Statement
Current AI agents lack a systematic API to crawl a live site, extract component hierarchies, and synthesize production‑ready code, causing poor performance on the WebsiteBench benchmark.

## 3. Proposed Solution
Provide a lightweight Python package that wraps urllib for page retrieval, uses html.parser to build a component tree, and generates stub code that can be fed to downstream LLMs for full implementation.

## 4. Key Features
- Fetch page HTML via urllib
- Parse UI component hierarchy with html.parser
- Generate placeholder Python code for the extracted UI

## 5. Technology Stack
- Python 3.11
- urllib
- html.parser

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
git clone https://github.com/Gowthamkumar09/websitebench-devtool.git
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
python -m src.app https://example.com
```

Expected output:

```text
# Generated UI components
components = [{'tag': 'html', 'children': [{'tag': 'head', 'children': []}, {'tag': 'body', 'children': []}]}]
```

## 13. API Documentation
WebsiteExtractor.fetch_page(url) -> str; WebsiteExtractor.parse_components(html) -> list; WebsiteExtractor.generate_code(tree) -> str; WebsiteExtractor.extract_and_generate(url) -> str (full workflow).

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
