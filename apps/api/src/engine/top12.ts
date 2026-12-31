/**
 * Top-12 major upgrades (ChatGPT roadmap, 2026-12-31) — feasible core.
 *
 * Each function strengthens an existing v1 system with a deterministic,
 * testable contract. Nothing here fakes the external parts: container
 * isolation, paid persistence and true multi-host DevOps remain named
 * limits in docs/TOP12_UPGRADES.md. Verdicts require evidence; agent
 * opinion alone never passes a gate.
 */
import { scanSecurity } from './advanced.js';
import { sandboxPlan } from './next-level.js';
import type { PatchFile } from './patch-guardrails.js';
import type { SweepHistoryRow } from './sweep-history.js';
import { sweepTrends } from './sweep-history.js';

// ── 1. Advanced orchestrator: capability-scored plan ──────────────────
export interface AgentCapability { slug: string; skills: string[]; cleanRate?: number }
const STAGES: Array<{ key: string; title: string; skills: string[]; dependsOn: string[] }> = [
  { key: 'research', title: 'Research requirements and evidence', skills: ['research', 'analysis'], dependsOn: [] },
  { key: 'design', title: 'Design architecture and acceptance criteria', skills: ['architecture', 'design'], dependsOn: ['research'] },
  { key: 'build', title: 'Implement smallest verified slice', skills: ['backend', 'frontend', 'code'], dependsOn: ['design'] },
  { key: 'qa', title: 'Independent QA: tests, security, docs', skills: ['testing', 'security', 'qa'], dependsOn: ['build'] },
  { key: 'ship', title: 'Verified ship with rollback plan', skills: ['devops', 'deployment', 'release'], dependsOn: ['qa'] },
];
export function planOrchestration(goal: string, agents: AgentCapability[]) {
  const words = new Set(goal.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const tasks = STAGES.map((stage) => {
    const ranked = agents.map((a) => {
      const skillHits = a.skills.filter((s) => stage.skills.includes(s.toLowerCase())).length;
      const goalHits = a.skills.filter((s) => words.has(s.toLowerCase())).length;
      const score = skillHits * 10 + goalHits * 3 + Math.round((a.cleanRate ?? 0.5) * 5);
      return { slug: a.slug, score };
    }).sort((x, y) => y.score - x.score || x.slug.localeCompare(y.slug));
    return { ...stage, assignedAgent: ranked[0]?.slug ?? null, assignmentScore: ranked[0]?.score ?? 0,
      acceptanceCriteria: ['Evidence recorded (diff/test/artifact or explicit blocker).', 'No fake-done: opinion alone cannot complete this stage.'] };
  });
  return { goal: goal.slice(0, 500), tasks, unassigned: tasks.filter((t) => !t.assignedAgent).map((t) => t.key) };
}

// ── 2. Sandbox policy (honest: process isolation, not container) ─────
export function sandboxPolicy(command: string, args: string[] = []) {
  const plan = sandboxPlan(command, args);
  return { ...plan, isolation: 'process' as const, networkBlocked: false,
    limits: { heapMb: 256, envAllowlist: true, shell: false },
    honestLimit: 'No container/network isolation on free host; secrets stripped, heap/time capped. Container needs paid/host change.' };
}

// ── 3. Self-correction: bounded, never repeat same failure ───────────
export function failureFingerprint(error: string): string {
  return error.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 160);
}
export function selfCorrectionDecision(attempts: Array<{ error: string; patchChanged: boolean }>, maxAttempts = 3) {
  const cap = Math.max(1, Math.min(5, maxAttempts));
  if (attempts.length >= cap) return { action: 'stop' as const, reason: `attempt cap ${cap} reached`, nextAttempt: null };
  const last = attempts[attempts.length - 1];
  if (last && !last.patchChanged) return { action: 'stop' as const, reason: 'last repair changed nothing', nextAttempt: null };
  const prints = attempts.map((a) => failureFingerprint(a.error));
  if (prints.length >= 2 && prints[prints.length - 1] === prints[prints.length - 2]) {
    return { action: 'stop' as const, reason: 'same failure repeated; new approach or human needed', nextAttempt: null };
  }
  return { action: 'retry' as const, reason: 'bounded repair with changed patch and new failure signal', nextAttempt: attempts.length + 1 };
}

// ── 4. Independent QA gate: evidence only ────────────────────────────
export interface QaEvidence { diffLines: number; testsPassed: boolean; typecheckPassed: boolean; buildArtifactHash?: string | null; securityCritical: number; docsUpdated: boolean; screenshotApproved?: boolean; isVisual?: boolean }
export function independentQaGate(e: QaEvidence) {
  const checks = [
    { id: 'diff', ok: e.diffLines > 0, detail: `${e.diffLines} diff lines` },
    { id: 'tests', ok: e.testsPassed, detail: 'executed tests' },
    { id: 'typecheck', ok: e.typecheckPassed, detail: 'typecheck' },
    { id: 'artifact', ok: Boolean(e.buildArtifactHash && /^[a-f0-9]{16,}$/i.test(e.buildArtifactHash)), detail: 'hashed build artifact' },
    { id: 'security', ok: e.securityCritical === 0, detail: `${e.securityCritical} critical findings` },
    { id: 'docs', ok: e.docsUpdated, detail: 'docs match code' },
    ...(e.isVisual ? [{ id: 'screenshot', ok: e.screenshotApproved === true, detail: 'human screenshot approval' }] : []),
  ];
  const failed = checks.filter((c) => !c.ok).map((c) => c.id);
  return { verdict: failed.length === 0 ? 'approve' as const : 'reject' as const, checks, failed,
    note: 'Independent of builder/debate: missing evidence rejects regardless of agent opinion.' };
}

// ── 5. Long-term memory consolidation ────────────────────────────────
export interface MemoryNode { key: string; value: string; at: string; source: string }
export function consolidateMemory(nodes: MemoryNode[], nowMs = Date.now()) {
  const byKey = new Map<string, MemoryNode[]>();
  for (const n of nodes) { const k = n.key.trim().toLowerCase(); byKey.set(k, [...(byKey.get(k) ?? []), n]); }
  const kept: Array<MemoryNode & { ageDays: number }> = []; const contradictions: string[] = [];
  for (const [key, list] of byKey) {
    const sorted = [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    if (new Set(list.map((n) => n.value.trim())).size > 1) contradictions.push(key);
    kept.push({ ...sorted[0], ageDays: Math.max(0, Math.floor((nowMs - Date.parse(sorted[0].at)) / 86400000)) });
  }
  return { kept, contradictions, droppedDuplicates: nodes.length - kept.length,
    persistence: 'Repo/GitHub-backed nodes survive restart; operator SQLite nodes reset on free host (labelled, never fabricated back).' };
}

// ── 6. Structured collaboration handoff ──────────────────────────────
export function buildHandoff(p: { from: string; to: string; taskKey: string; summary: string; evidence: string[]; risks?: string[] }) {
  const errors: string[] = [];
  if (!p.from || !p.to || p.from === p.to) errors.push('from/to must differ');
  if (!p.taskKey) errors.push('taskKey required');
  if (p.summary.trim().length < 10) errors.push('summary too thin');
  if (!p.evidence?.length) errors.push('evidence required; opinion-only handoff rejected');
  return { ok: errors.length === 0, errors, handoff: errors.length ? null : { ...p, risks: p.risks ?? [], at: new Date().toISOString() } };
}

// ── 7. DevOps health / rollback decision ─────────────────────────────
export function devopsDecision(p: { healthOk: boolean; sweepClean: string | null; ciGreen: boolean; previousHealthyCommit?: string | null }) {
  if (p.healthOk && p.ciGreen && p.sweepClean && !p.sweepClean.startsWith('0/')) {
    return { action: 'promote' as const, reason: 'health + CI + sweep evidence green', rollbackTo: null };
  }
  if (p.previousHealthyCommit) return { action: 'rollback' as const, reason: 'current evidence not green; restore last healthy', rollbackTo: p.previousHealthyCommit };
  return { action: 'hold' as const, reason: 'evidence not green and no healthy rollback target recorded', rollbackTo: null };
}

// ── 8. Real-time dashboard snapshot (real inputs only) ───────────────
export function dashboardSnapshot(p: { missionsQueued: number; missionsDone: number; sweepClean: string | null; scoutIssues: number; heartbeatAt: string | null; lastError: string | null }) {
  const heartbeatAgeSec = p.heartbeatAt ? Math.max(0, Math.round((Date.now() - Date.parse(p.heartbeatAt)) / 1000)) : null;
  return { ...p, heartbeatAgeSec, stale: heartbeatAgeSec === null || heartbeatAgeSec > 900,
    note: 'Snapshot of real counters; stale heartbeat is shown, never hidden.' };
}

// ── 9. Intelligent model router scoring ──────────────────────────────
export interface ModelCandidate { id: string; quality: number; speed: number; costUsdPer1k: number; available: boolean; free: boolean }
export function routeModel(candidates: ModelCandidate[], task: { complexity: 'low' | 'medium' | 'high'; maxCostUsdPer1k?: number }) {
  const weights = task.complexity === 'high' ? { q: 0.65, s: 0.15, c: 0.2 } : task.complexity === 'low' ? { q: 0.3, s: 0.3, c: 0.4 } : { q: 0.5, s: 0.25, c: 0.25 };
  const scored = candidates.filter((c) => c.available && (task.maxCostUsdPer1k === undefined || c.costUsdPer1k <= task.maxCostUsdPer1k))
    .map((c) => ({ id: c.id, free: c.free, score: Math.round((c.quality * weights.q + c.speed * weights.s + (c.free ? 100 : Math.max(0, 100 - c.costUsdPer1k * 1000)) * weights.c) * 10) / 10 }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { primary: scored[0]?.id ?? null, fallbackOrder: scored.map((s) => s.id), scored,
    note: scored.length ? 'Fallback order is tested scoring, not provider marketing.' : 'No available model within budget; honest no-route.' };
}

// ── 10. Autonomous security engineer report ──────────────────────────
export function securityEngineerReport(files: PatchFile[]) {
  const scan = scanSecurity(files);
  const bySeverity: Record<string, number> = {};
  for (const f of scan.findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  return { ...scan, bySeverity, verdict: scan.critical > 0 ? 'block' as const : scan.findings.length ? 'revise' as const : 'pass' as const,
    scope: 'Secret/unsafe-pattern + unpinned-dependency scan. Not a substitute for dependency-vuln DB or container isolation.' };
}

// ── 11. Multi-project isolation ──────────────────────────────────────
export function projectNamespaceKey(projectId: string, kind: string, id: string): string {
  const clean = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean(projectId) || !clean(kind) || !clean(id)) throw new Error('project/kind/id required');
  return `${clean(projectId)}:${clean(kind)}:${clean(id)}`;
}
export function projectAccessGuard(p: { actorProjectId: string; resourceProjectId: string; action: 'read' | 'write' }) {
  const ok = p.actorProjectId === p.resourceProjectId;
  return { ok, reason: ok ? 'same project' : `cross-project ${p.action} denied (isolation)` };
}

// ── 12. Continuous improvement analytics ─────────────────────────────
export function continuousImprovement(rows: SweepHistoryRow[], attempts: Array<{ outcome?: string | number; agent?: string }>) {
  const trends = sweepTrends(rows);
  const verified = attempts.filter((a) => a.outcome === 'verified' || a.outcome === 1).length;
  const repeated = trends.filter((t) => t.runs >= 3 && t.cleanRate < 0.8).map((t) => t.slug);
  return {
    sweepRuns: rows.length,
    patchAttempts: attempts.length,
    patchVerifiedRate: attempts.length ? Math.round((verified / attempts.length) * 1000) / 1000 : null,
    regressed: trends.filter((t) => t.regressed).map((t) => t.slug),
    recovered: trends.filter((t) => t.recovered).map((t) => t.slug),
    repeatedWeakAgents: repeated,
    recommendation: rows.length < 3
      ? 'Insufficient sweep history (<3 runs); collect data before prompt/model changes.'
      : repeated.length ? `Focus next slice on repeated weak agents: ${repeated.join(', ')}.` : 'No repeated weak agent; keep benchmark + sweep evidence before adopting changes.',
  };
}

export const TOP12 = [
  'orchestrator', 'sandbox', 'self-correction', 'independent-qa', 'long-term-memory', 'collaboration',
  'devops', 'dashboard', 'model-router', 'security-engineer', 'multi-project', 'continuous-improvement',
] as const;
