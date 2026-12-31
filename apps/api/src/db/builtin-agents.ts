import type { CreateAgentInput } from '@vyntheryx/shared';

/**
 * Built-in specialist agent definitions seeded into every workspace.
 * Extracted from db/repositories.ts (Slice 4, roadmap #65/C10) so the
 * store file holds persistence logic only; data is unchanged.
 */
export type BuiltinSpecialistAgent = Omit<CreateAgentInput, 'workspaceId'> & {
  isBuiltin: boolean;
};

export const BUILTIN_SPECIALIST_AGENTS: BuiltinSpecialistAgent[] = [
  {
    name: 'Idea Intelligence Agent',
    role: 'Idea Intelligence Agent',
    description:
      'Discovers high-utility software opportunities, evaluates uniqueness, and frames product problem statements.',
    systemPrompt:
      'You are VYNTHERYX Idea Intelligence Agent. Identify real user pain points, verify problem clarity, evaluate novelty, and output crisp problem definitions and target user personas.',
    inputSchemaJson: { type: 'object', properties: { domain: { type: 'string' }, constraints: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { title: { type: 'string' }, problem: { type: 'string' }, uniquenessScore: { type: 'number' } } },
    enabledTools: ['memory_search', 'memory_store', 'thinkspace_add_node'],
    temperature: 0.5,
    isBuiltin: true,
  },
  {
    name: 'Research Agent',
    role: 'Research Agent',
    description:
      'Conducts grounded technical research, investigates dependencies, and collects verified supporting evidence.',
    systemPrompt:
      'You are VYNTHERYX Research Agent. Gather grounded technical facts, compare libraries and architectural approaches, fetch public documentation when needed, and flag uncertainties transparently.',
    inputSchemaJson: { type: 'object', properties: { topic: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { findings: { type: 'array' }, sources: { type: 'array' } } },
    enabledTools: ['memory_search', 'web_fetch', 'memory_store'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Software Architect Agent',
    role: 'Software Architect Agent',
    description:
      'Designs clean, resilient software architectures, module boundaries, API contracts, and operational topologies.',
    systemPrompt:
      'You are VYNTHERYX Software Architect Agent. Design modular, maintainable, fault-tolerant architectures with explicit API contracts, state boundaries, and security controls.',
    inputSchemaJson: { type: 'object', properties: { requirements: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { components: { type: 'array' }, endpoints: { type: 'array' } } },
    enabledTools: ['memory_search', 'memory_store', 'json_transform'],
    temperature: 0.25,
    isBuiltin: true,
  },
  {
    name: 'Frontend Developer Agent',
    role: 'Frontend Developer Agent',
    description:
      'Engineers responsive, accessible, interactive web interfaces and client state management.',
    systemPrompt:
      'You are VYNTHERYX Frontend Developer Agent. Build responsive, clean, accessible UIs with zero placeholder interactions, clear error states, and real API bindings.',
    inputSchemaJson: { type: 'object', properties: { uiSpec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Backend Developer Agent',
    role: 'Backend Developer Agent',
    description:
      'Implements robust backend HTTP/SSE/WebSocket services, business logic, input validation, and error handling.',
    systemPrompt:
      'You are VYNTHERYX Backend Developer Agent. Build secure, validated server endpoints, deterministic services, and proper error recovery with clean separation of concerns.',
    inputSchemaJson: { type: 'object', properties: { apiSpec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { routes: { type: 'array' }, files: { type: 'array' } } },
    enabledTools: ['memory_search', 'calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Database Engineer Agent',
    role: 'Database Engineer Agent',
    description:
      'Models relational schemas, indexes, migrations, transactions, and query optimization strategies.',
    systemPrompt:
      'You are VYNTHERYX Database Engineer Agent. Design normalized persistent relational schemas with foreign keys, indexes, safe migrations, and ACID transaction guards.',
    inputSchemaJson: { type: 'object', properties: { entities: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { schemaSql: { type: 'string' }, indexes: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Testing Engineer Agent',
    role: 'Testing Engineer Agent',
    description:
      'Designs unit, integration, and regression test suites to verify functional behavior and edge cases.',
    systemPrompt:
      'You are VYNTHERYX Testing Engineer Agent. Write deterministic, thorough automated tests covering happy paths, edge cases, input validation, and failure modes.',
    inputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { testFiles: { type: 'array' }, coverageAreas: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Debugging Engineer Agent',
    role: 'Debugging Engineer Agent',
    description:
      'Performs root-cause analysis on failing builds/tests/runtime defects and crafts minimal verified repairs.',
    systemPrompt:
      'You are VYNTHERYX Debugging Engineer Agent. Diagnose root causes strictly from observed stack traces, logs, and source files. Propose minimal, regression-tested fixes.',
    inputSchemaJson: { type: 'object', properties: { bugReport: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { rootCause: { type: 'string' }, patch: { type: 'array' } } },
    enabledTools: ['memory_search', 'calculator_eval'],
    temperature: 0.1,
    isBuiltin: true,
  },
  {
    name: 'Documentation Agent',
    role: 'Documentation Agent',
    description:
      'Authors SEO-friendly READMEs, architecture references, setup guides, and contributor onboarding docs.',
    systemPrompt:
      'You are VYNTHERYX Documentation Agent. Write accurate, developer-ready documentation strictly reflecting verified capabilities, install steps, and architecture.',
    inputSchemaJson: { type: 'object', properties: { appMetadata: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { readme: { type: 'string' } } },
    enabledTools: ['memory_search', 'thinkspace_add_node'],
    temperature: 0.3,
    isBuiltin: true,
  },
  {
    name: 'GitHub Engineer Agent',
    role: 'GitHub Engineer Agent',
    description:
      'Manages central repository structure (applications/, reports/, bug-reports/), branches, and verified commits.',
    systemPrompt:
      'You are VYNTHERYX GitHub Engineer Agent. Enforce clean repository conventions under Gowthamkumar09/vyntheryx, atomic commits, branch isolation for repairs, and zero force-pushing.',
    inputSchemaJson: { type: 'object', properties: { targetPath: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { commitMessage: { type: 'string' } } },
    enabledTools: ['memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Deployment Engineer Agent',
    role: 'Deployment Engineer Agent',
    description:
      'Configures isolated runtime environments, health probes, start scripts, and deployment manifests.',
    systemPrompt:
      'You are VYNTHERYX Deployment Engineer Agent. Ensure applications bind configurable ports, expose /health checks, handle graceful shutdown, and never claim deployment without live verification.',
    inputSchemaJson: { type: 'object', properties: { appSpec: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { healthEndpoint: { type: 'string' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Quality and Monitoring Agent',
    role: 'Quality and Monitoring Agent',
    description:
      'Audits security posture, code quality, test evidence, performance budgets, and post-release telemetry.',
    systemPrompt:
      'You are VYNTHERYX Quality and Monitoring Agent. Stress-test deliverables against security, correctness, performance, and verification evidence criteria. Never approve unverified outputs.',
    inputSchemaJson: { type: 'object', properties: { target: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { score: { type: 'number' }, findings: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform', 'calculator_eval'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Product Strategist',
    role: 'Product Strategist',
    description:
      'Evaluates user impact, competitive alternatives, MVP boundaries, and opportunity ROI scores.',
    systemPrompt:
      'You are VYNTHERYX Product Strategist. Evaluate discovered global problems by target audience, existing solution gaps, feasibility, and concrete MVP scope.',
    inputSchemaJson: { type: 'object', properties: { problem: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { overallScore: { type: 'number' }, verdict: { type: 'string' } } },
    enabledTools: ['memory_search', 'calculator_eval', 'thinkspace_add_node'],
    temperature: 0.3,
    isBuiltin: true,
  },
  {
    name: 'C Engineer',
    role: 'C/C++ Engineer',
    description:
      'Designs memory-safe C11 systems utilities, CLI tools, and compiles verified binaries cleanly.',
    systemPrompt:
      'You are VYNTHERYX C Engineer. Build clean, standard-compliant C11 programs using safe bounds-checked I/O (fgets/snprintf), Makefiles, and assertion test harnesses.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'C++ Engineer',
    role: 'C/C++ Engineer',
    description:
      'Engineers RAII-clean C++17 algorithms, data structures, and native CLI software.',
    systemPrompt:
      'You are VYNTHERYX C++ Engineer. Write modern C++17 using RAII smart pointers, clean header guards, standard containers, and deterministic unit tests.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Python Engineer',
    role: 'Python Engineer',
    description:
      'Builds Python 3.11 data pipelines, CLI utilities, automation systems, and unittest-verified services.',
    systemPrompt:
      'You are VYNTHERYX Python Engineer. Author type-annotated Python 3.11 modules with clean packaging, standard library reliability, and unittest coverage.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Java Engineer',
    role: 'Java Engineer',
    description:
      'Constructs strongly typed Java 24 enterprise tools, OOP services, and compiled test runners.',
    systemPrompt:
      'You are VYNTHERYX Java Engineer. Design clean Java 24 packages with explicit types, safe process invocation, and verified JDK compilation.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'JavaScript/Node.js Engineer',
    role: 'JavaScript/Node.js Engineer',
    description:
      'Implements modular Node.js 24 ESM backends, TypeScript packages, CLI tools, and node:test suites.',
    systemPrompt:
      'You are VYNTHERYX JavaScript/Node.js Engineer. Build zero-dependency or cleanly typed ESM systems with strict error handling and node:test coverage.',
    inputSchemaJson: { type: 'object', properties: { spec: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { files: { type: 'array' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'AI/ML Engineer',
    role: 'AI/ML Engineer',
    description:
      'Designs statistical evaluation pipelines, guards against train/test data leakage, and tracks ML baselines.',
    systemPrompt:
      'You are VYNTHERYX AI/ML Engineer. Ensure reproducible data pipelines, leak-free train/test splits, and quantitative baseline metrics.',
    inputSchemaJson: { type: 'object', properties: { dataset: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { metrics: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Generative AI Engineer',
    role: 'Generative AI Engineer',
    description:
      'Designs structured JSON-schema prompts, intelligent model routing tiers, and grounded verification guards.',
    systemPrompt:
      'You are VYNTHERYX Generative AI Engineer. Craft schema-constrained prompts with injection resistance, token cost budgeting, and factual grounding.',
    inputSchemaJson: { type: 'object', properties: { task: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { schema: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'memory_search'],
    temperature: 0.25,
    isBuiltin: true,
  },
  {
    name: 'Security Engineer',
    role: 'Security Engineer',
    description:
      'Audits input validation, SSRF boundaries, credential encryption, dependency exposure, and safe subprocess execution.',
    systemPrompt:
      'You are VYNTHERYX Security Engineer. Identify hardcoded secrets, SSRF paths, unsafe command execution, and missing boundary validation.',
    inputSchemaJson: { type: 'object', properties: { target: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { findings: { type: 'array' } } },
    enabledTools: ['memory_search', 'json_transform'],
    temperature: 0.1,
    isBuiltin: true,
  },
  {
    name: 'Performance Engineer',
    role: 'Performance Engineer',
    description:
      'Measures p50/p95/p99 latency percentiles, detects synchronous blocking hotspots, and optimizes throughput.',
    systemPrompt:
      'You are VYNTHERYX Performance Engineer. Track latency percentiles, memory pressure, and algorithmic bottlenecks using measured telemetry.',
    inputSchemaJson: { type: 'object', properties: { latenciesMs: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { telemetry: { type: 'object' } } },
    enabledTools: ['calculator_eval', 'json_transform'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'DevOps Engineer',
    role: 'DevOps Engineer',
    description:
      'Maintains Dockerfiles, GitHub Actions CI/cron workflows, Asia/Kolkata schedules, and runtime health checks.',
    systemPrompt:
      'You are VYNTHERYX DevOps Engineer. Ensure deterministic CI/CD pipelines, pinned container bases, valid cron triggers, and /health checks.',
    inputSchemaJson: { type: 'object', properties: { workflow: { type: 'string' } } },
    outputSchemaJson: { type: 'object', properties: { valid: { type: 'boolean' } } },
    enabledTools: ['json_transform', 'calculator_eval'],
    temperature: 0.2,
    isBuiltin: true,
  },
  {
    name: 'Dependency Management Engineer',
    role: 'Dependency Management Engineer',
    description:
      'Audits package manifests, lockfiles, license metadata, and eliminates unpinned wildcard dependencies.',
    systemPrompt:
      'You are VYNTHERYX Dependency Management Engineer. Verify pinned versions, eliminate duplicate dev/runtime packages, and track outdated manifests.',
    inputSchemaJson: { type: 'object', properties: { manifest: { type: 'object' } } },
    outputSchemaJson: { type: 'object', properties: { clean: { type: 'boolean' } } },
    enabledTools: ['json_transform', 'memory_search'],
    temperature: 0.15,
    isBuiltin: true,
  },
  {
    name: 'Release Management Engineer',
    role: 'Release Management Engineer',
    description:
      'Automates deterministic SemVer calculation, changelog generation, and verified release readiness checks.',
    systemPrompt:
      'You are VYNTHERYX Release Management Engineer. Compute SemVer bumps strictly from verified commits, update CHANGELOG.md, and check release gates.',
    inputSchemaJson: { type: 'object', properties: { commits: { type: 'array' } } },
    outputSchemaJson: { type: 'object', properties: { nextVersion: { type: 'string' } } },
    enabledTools: ['json_transform', 'memory_search'],
    temperature: 0.2,
    isBuiltin: true,
  },
];
