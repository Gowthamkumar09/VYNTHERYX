/**
 * Phase 14 reliability slice: recovery, checkpoint/resume, idempotency,
 * leases, agent permission matrix, independent security publish gate and
 * disaster-recovery restore verification.
 *
 * Honest limits: checkpoints/leases/idempotency live in ONE host's
 * SQLite file. That survives a process crash/restart on that host and
 * dedupes retries against that host, but it is NOT a distributed lock
 * or consensus store: two hosts with two SQLite files can both hold a
 * "lease". Multi-host safety still needs a shared transactional store.
 * Nothing here widens who can publish/deploy/delete: dangerous actions
 * always need a named human approval on top of the capability matrix.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { PatchFile } from './patch-guardrails.js';
import {
  checkPublishQualityGate,
  type QualityGateInput,
} from './publish-quality-gate.js';
import {
  dependencySbomScan,
  securityEngineerReport,
  type SbomInput,
} from './top12.js';

export const RELIABILITY_LIMITS =
  'Single-host SQLite only: checkpoint/lease/idempotency survive a process ' +
  'restart on that host, they are not distributed locks and give no ' +
  'cross-host mutual exclusion. On the free host the disk itself is ' +
  'ephemeral, so durable truth remains the git repo (applications/, ' +
  'reports/) plus any operator-kept backup copy.';

// ── Recovery: partial / interrupted generation ───────────────────────

export interface GenerationAssessment {
  status: 'complete' | 'partial' | 'empty';
  present: string[];
  missing: string[];
  /** Partial work can be resumed/finished; empty work starts over. */
  resumable: boolean;
  reason: string;
}

const GENERATION_REQUIREMENTS: Array<{ id: string; test: (f: string) => boolean }> = [
  { id: 'readme', test: (f) => /^readme\.md$/i.test(f) },
  { id: 'manifest', test: (f) => /^(vyntheryx|vyntrix)\.meta\.json$/i.test(f) },
  { id: 'license', test: (f) => /^licen[cs]e(\.(md|txt))?$/i.test(f) },
  { id: 'tests', test: (f) => /(^|\/)(tests?|__tests__)(\/|$)|(^|\/)test_[^/]+$|[^/]+\.test\.[^/]+$/i.test(f) },
  {
    id: 'source',
    test: (f) =>
      /\.(py|mjs|cjs|js|ts|tsx|java|c|cpp|h|hpp)$/i.test(f) &&
      !/(^|\/)(tests?|__tests__)(\/|$)|(^|\/)test_[^/]+$|[^/]+\.test\.[^/]+$/i.test(f),
  },
];

/**
 * Classify a generated app folder after an interruption. A folder with
 * some but not all required parts is 'partial' (resumable: finish the
 * missing parts, never publish as-is); no parts at all is 'empty'.
 */
export function assessGenerationCompleteness(
  relativeFiles: string[],
): GenerationAssessment {
  const files = relativeFiles.map((f) => f.replaceAll('\\', '/'));
  const present: string[] = [];
  const missing: string[] = [];
  for (const req of GENERATION_REQUIREMENTS) {
    (files.some(req.test) ? present : missing).push(req.id);
  }
  if (missing.length === 0) {
    return { status: 'complete', present, missing, resumable: false, reason: 'All required parts present.' };
  }
  if (present.length === 0) {
    return { status: 'empty', present, missing, resumable: false, reason: 'No generated parts found; generation never landed, start over.' };
  }
  return {
    status: 'partial',
    present,
    missing,
    resumable: true,
    reason: `Interrupted/partial generation: missing ${missing.join(', ')}. Resume by generating only the missing parts; do not publish partial output.`,
  };
}

// ── Recovery: stale running state reset ──────────────────────────────

export interface RunningRecord {
  id: string;
  status: string;
  updatedAt?: string | null;
  startedAt?: string | null;
  [key: string]: unknown;
}

/**
 * A record stuck in 'running' past the stale window (or with an
 * unreadable timestamp) belongs to a dead process: reset it to
 * 'queued' so it can be claimed again. Fresh running records and all
 * other statuses are untouched. Input records are never mutated.
 */
export function resetStaleRunning<T extends RunningRecord>(
  records: T[],
  options: { nowMs?: number; staleMs?: number } = {},
): { records: T[]; resetIds: string[] } {
  const nowMs = options.nowMs ?? Date.now();
  const staleMs = options.staleMs ?? 35 * 60_000;
  const resetIds: string[] = [];
  const out = records.map((record) => {
    if (record.status !== 'running') return record;
    const stamp = Date.parse(record.updatedAt ?? record.startedAt ?? '');
    const stale = Number.isNaN(stamp) || nowMs - stamp > staleMs;
    if (!stale) return record;
    resetIds.push(record.id);
    return {
      ...record,
      status: 'queued',
      executionNote:
        'Reset from stale running state after restart/interruption; queued for re-claim, not faked as still running.',
    };
  });
  return { records: out, resetIds };
}

// ── Checkpoint / resume + idempotency + leases (single-host SQLite) ──

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function payloadHash(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export interface Checkpoint {
  runId: string;
  step: string;
  state: unknown;
  checksum: string;
  updatedAt: string;
}

export interface Lease {
  name: string;
  owner: string;
  fencingToken: number;
  expiresAt: string;
  /** True when this acquire took over an expired lease. */
  reclaimed: boolean;
}

export class ReliabilityStore {
  readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(dbPath = ':memory:', options: { now?: () => number } = {}) {
    this.db = new DatabaseSync(dbPath);
    this.now = options.now ?? Date.now;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS reliability_checkpoints (
        run_id TEXT PRIMARY KEY, step TEXT NOT NULL, state_json TEXT NOT NULL,
        checksum TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reliability_idempotency (
        key TEXT PRIMARY KEY, payload_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('in-progress','completed','failed')),
        result_json TEXT, attempts INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reliability_leases (
        name TEXT PRIMARY KEY, owner TEXT NOT NULL,
        fencing_token INTEGER NOT NULL, expires_at INTEGER NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // Checkpoint/resume. Checksum guards against torn/corrupted rows: a
  // checkpoint that fails verification is reported, never trusted.
  saveCheckpoint(runId: string, step: string, state: unknown): Checkpoint {
    if (!runId || !step) throw new Error('runId and step required');
    const stateJson = canonicalJson(state);
    const checksum = crypto.createHash('sha256').update(stateJson).digest('hex');
    const at = this.now();
    this.db
      .prepare(
        `INSERT INTO reliability_checkpoints (run_id, step, state_json, checksum, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET step=excluded.step,
           state_json=excluded.state_json, checksum=excluded.checksum,
           updated_at=excluded.updated_at`,
      )
      .run(runId, step, stateJson, checksum, at);
    return { runId, step, state, checksum, updatedAt: new Date(at).toISOString() };
  }

  loadCheckpoint(
    runId: string,
  ): { checkpoint: Checkpoint | null; corrupted: boolean } {
    const row = this.db
      .prepare('SELECT * FROM reliability_checkpoints WHERE run_id = ?')
      .get(runId) as
      | { step: string; state_json: string; checksum: string; updated_at: number }
      | undefined;
    if (!row) return { checkpoint: null, corrupted: false };
    const actual = crypto.createHash('sha256').update(row.state_json).digest('hex');
    if (actual !== row.checksum) return { checkpoint: null, corrupted: true };
    try {
      return {
        checkpoint: {
          runId,
          step: row.step,
          state: JSON.parse(row.state_json) as unknown,
          checksum: row.checksum,
          updatedAt: new Date(row.updated_at).toISOString(),
        },
        corrupted: false,
      };
    } catch {
      return { checkpoint: null, corrupted: true };
    }
  }

  /** Steps still to run after the checkpointed step, in declared order. */
  resumePlan(
    runId: string,
    steps: string[],
  ): { remaining: string[]; completed: string[]; corrupted: boolean; warning: string | null } {
    const { checkpoint, corrupted } = this.loadCheckpoint(runId);
    if (corrupted) {
      return {
        remaining: [...steps],
        completed: [],
        corrupted: true,
        warning: 'Checkpoint failed checksum verification; restarting from the first step instead of trusting corrupted state.',
      };
    }
    if (!checkpoint) return { remaining: [...steps], completed: [], corrupted: false, warning: null };
    const idx = steps.indexOf(checkpoint.step);
    if (idx === -1) {
      return {
        remaining: [...steps],
        completed: [],
        corrupted: false,
        warning: `Checkpoint step "${checkpoint.step}" is not in the declared step list; restarting from the first step.`,
      };
    }
    return {
      remaining: steps.slice(idx + 1),
      completed: steps.slice(0, idx + 1),
      corrupted: false,
      warning: null,
    };
  }

  // Idempotency: same key + same payload dedupes; same key + different
  // payload is a conflict; a failed attempt may be claimed again.
  claimIdempotency(
    key: string,
    payload: unknown,
  ):
    | { claimed: true; attempts: number }
    | { claimed: false; deduped: true; status: string; result: unknown }
    | { claimed: false; conflict: true; status: string } {
    if (!key) throw new Error('idempotency key required');
    const hash = payloadHash(payload);
    const at = this.now();
    const row = this.db
      .prepare('SELECT * FROM reliability_idempotency WHERE key = ?')
      .get(key) as
      | { payload_hash: string; status: string; result_json: string | null; attempts: number }
      | undefined;
    if (!row) {
      this.db
        .prepare(
          `INSERT INTO reliability_idempotency (key, payload_hash, status, attempts, updated_at)
           VALUES (?, ?, 'in-progress', 1, ?)`,
        )
        .run(key, hash, at);
      return { claimed: true, attempts: 1 };
    }
    if (row.payload_hash !== hash) {
      return { claimed: false, conflict: true, status: row.status };
    }
    if (row.status === 'failed') {
      const attempts = row.attempts + 1;
      this.db
        .prepare(
          `UPDATE reliability_idempotency SET status='in-progress', result_json=NULL,
             attempts=?, updated_at=? WHERE key=?`,
        )
        .run(attempts, at, key);
      return { claimed: true, attempts };
    }
    return {
      claimed: false,
      deduped: true,
      status: row.status,
      result: row.result_json ? (JSON.parse(row.result_json) as unknown) : null,
    };
  }

  completeIdempotency(key: string, result: unknown): void {
    this.db
      .prepare(
        `UPDATE reliability_idempotency SET status='completed', result_json=?, updated_at=?
         WHERE key=? AND status='in-progress'`,
      )
      .run(canonicalJson(result), this.now(), key);
  }

  failIdempotency(key: string): void {
    this.db
      .prepare(
        `UPDATE reliability_idempotency SET status='failed', updated_at=?
         WHERE key=? AND status='in-progress'`,
      )
      .run(this.now(), key);
  }

  // Leases with fencing tokens: an expired lease may be reclaimed, and
  // every takeover bumps the token so a zombie owner can be detected
  // (its token no longer matches) instead of silently double-running.
  acquireLease(name: string, owner: string, ttlMs: number): Lease | null {
    if (!name || !owner || ttlMs <= 0) throw new Error('name, owner and positive ttlMs required');
    const at = this.now();
    const expiresAt = at + ttlMs;
    const row = this.db
      .prepare('SELECT * FROM reliability_leases WHERE name = ?')
      .get(name) as { owner: string; fencing_token: number; expires_at: number } | undefined;
    if (!row) {
      this.db
        .prepare('INSERT INTO reliability_leases (name, owner, fencing_token, expires_at) VALUES (?, ?, 1, ?)')
        .run(name, owner, expiresAt);
      return { name, owner, fencingToken: 1, expiresAt: new Date(expiresAt).toISOString(), reclaimed: false };
    }
    if (row.owner === owner && row.expires_at > at) {
      this.db
        .prepare('UPDATE reliability_leases SET expires_at=? WHERE name=?')
        .run(expiresAt, name);
      return { name, owner, fencingToken: row.fencing_token, expiresAt: new Date(expiresAt).toISOString(), reclaimed: false };
    }
    if (row.expires_at > at) return null; // held by someone else, still valid
    const token = row.fencing_token + 1;
    this.db
      .prepare('UPDATE reliability_leases SET owner=?, fencing_token=?, expires_at=? WHERE name=?')
      .run(owner, token, expiresAt, name);
    return { name, owner, fencingToken: token, expiresAt: new Date(expiresAt).toISOString(), reclaimed: true };
  }

  /** Only the current owner presenting the current fencing token releases. */
  releaseLease(name: string, owner: string, fencingToken: number): boolean {
    const info = this.db
      .prepare('DELETE FROM reliability_leases WHERE name=? AND owner=? AND fencing_token=?')
      .run(name, owner, fencingToken);
    return Number(info.changes) > 0;
  }

  leaseIsCurrent(name: string, owner: string, fencingToken: number): boolean {
    const row = this.db
      .prepare('SELECT * FROM reliability_leases WHERE name = ?')
      .get(name) as { owner: string; fencing_token: number; expires_at: number } | undefined;
    return Boolean(
      row && row.owner === owner && row.fencing_token === fencingToken && row.expires_at > this.now(),
    );
  }
}

// ── Agent permission capability matrix (deny-by-default) ─────────────

export const AGENT_CAPABILITIES = [
  'read-repo',
  'write-code',
  'run-tests',
  'security-review',
  'network-fetch',
  'open-issue',
  'publish-repo',
  'deploy',
  'merge-to-main',
  'delete',
  'force-push',
  'manage-secrets',
  'approve-own-work',
] as const;
export type AgentCapabilityName = (typeof AGENT_CAPABILITIES)[number];

/** Capabilities no agent gets alone: a named human must approve each use. */
export const DANGEROUS_CAPABILITIES: ReadonlySet<string> = new Set([
  'publish-repo',
  'deploy',
  'merge-to-main',
  'delete',
  'force-push',
  'manage-secrets',
]);

const READ: AgentCapabilityName[] = ['read-repo'];
const BUILD: AgentCapabilityName[] = ['read-repo', 'write-code', 'run-tests'];

/**
 * Least-privilege matrix for the 25 registered agents. Unknown agents
 * and unknown capabilities are denied. No agent holds delete,
 * force-push, manage-secrets or approve-own-work at all; publish /
 * deploy / merge additionally require human approval at use time.
 */
export const AGENT_PERMISSION_MATRIX: Record<string, readonly AgentCapabilityName[]> = {
  'ai-ml-engineer': BUILD,
  'backend-agent': BUILD,
  'c-engineer': BUILD,
  'cpp-engineer': BUILD,
  'database-engineer': BUILD,
  'debugging-agent': BUILD,
  'dependency-management-agent': [...READ, 'write-code', 'run-tests', 'network-fetch'],
  'deployment-agent': [...READ, 'run-tests', 'deploy'],
  'devops-agent': [...READ, 'write-code', 'run-tests', 'deploy'],
  'documentation-agent': [...READ, 'write-code'],
  'frontend-agent': BUILD,
  'generative-ai-engineer': BUILD,
  'github-agent': [...READ, 'write-code', 'run-tests', 'open-issue', 'publish-repo', 'merge-to-main'],
  'idea-intelligence-agent': [...READ, 'network-fetch', 'open-issue'],
  'java-engineer': BUILD,
  'javascript-engineer': BUILD,
  'performance-agent': [...READ, 'run-tests'],
  'product-strategist': READ,
  'python-engineer': BUILD,
  'quality-monitoring-agent': [...READ, 'run-tests', 'security-review'],
  'release-management-agent': [...READ, 'run-tests', 'publish-repo', 'merge-to-main'],
  'research-agent': [...READ, 'network-fetch'],
  'security-agent': [...READ, 'run-tests', 'security-review'],
  'software-architect': [...READ, 'write-code'],
  'testing-agent': [...READ, 'write-code', 'run-tests', 'security-review'],
};

export function agentCan(slug: string, capability: string): boolean {
  const granted = AGENT_PERMISSION_MATRIX[slug];
  if (!granted) return false; // unknown agent: deny-by-default
  return (granted as readonly string[]).includes(capability);
}

export function authorizeAgentAction(input: {
  slug: string;
  capability: string;
  humanApprovedBy?: string | null;
}): { allowed: boolean; requiresHumanApproval: boolean; reason: string } {
  const dangerous = DANGEROUS_CAPABILITIES.has(input.capability);
  if (!(AGENT_CAPABILITIES as readonly string[]).includes(input.capability)) {
    return { allowed: false, requiresHumanApproval: dangerous, reason: `Unknown capability "${input.capability}" denied (deny-by-default).` };
  }
  if (!agentCan(input.slug, input.capability)) {
    return { allowed: false, requiresHumanApproval: dangerous, reason: `Agent ${input.slug} does not hold capability ${input.capability} in the permission matrix.` };
  }
  if (dangerous) {
    const approver = input.humanApprovedBy?.trim();
    if (!approver || AGENT_PERMISSION_MATRIX[approver]) {
      return {
        allowed: false,
        requiresHumanApproval: true,
        reason: `${input.capability} is a dangerous action: it needs approval from a named human operator (an agent cannot approve it, including itself).`,
      };
    }
    return { allowed: true, requiresHumanApproval: true, reason: `${input.capability} approved by human operator ${approver}.` };
  }
  return { allowed: true, requiresHumanApproval: false, reason: `${input.slug} holds ${input.capability}.` };
}

// ── Independent security reviewer publish gate ───────────────────────

export interface HumanApproval {
  approvedBy: string;
  /** Dangerous capabilities the human explicitly approved for this publish. */
  actions: string[];
}

export interface SecurityReviewInput {
  builderSlug: string;
  reviewerSlug: string;
  files: PatchFile[];
  manifests?: SbomInput[];
  quality?: QualityGateInput;
  /** Dangerous capabilities this publish would exercise. */
  actions?: string[];
  humanApproval?: HumanApproval | null;
}

/**
 * Publish gate with an independent reviewer: the reviewer must differ
 * from the builder and hold security-review capability. Combines the
 * top12 security scan + dependency SBOM scan (critical AND high block),
 * the publish quality gate when supplied, and the human-approval
 * policy for dangerous actions. Agent opinion never overrides a block.
 */
export function independentSecurityReview(input: SecurityReviewInput): {
  verdict: 'approve' | 'block' | 'needs-human-approval';
  blockers: string[];
  warnings: string[];
  counts: { critical: number; high: number; medium: number; low: number };
  reviewerIndependent: boolean;
} {
  const blockers: string[] = [];
  const warnings: string[] = [];

  const reviewerIndependent =
    input.reviewerSlug !== input.builderSlug &&
    agentCan(input.reviewerSlug, 'security-review');
  if (input.reviewerSlug === input.builderSlug) {
    blockers.push('Reviewer is the builder: self-review is not independent and cannot approve a publish.');
  } else if (!agentCan(input.reviewerSlug, 'security-review')) {
    blockers.push(`Reviewer ${input.reviewerSlug} does not hold security-review capability.`);
  }

  const scan = securityEngineerReport(input.files);
  const sbom = input.manifests?.length ? dependencySbomScan(input.manifests) : null;
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of scan.findings) {
    counts[f.severity as keyof typeof counts]++;
    if (f.severity === 'critical' || f.severity === 'high') {
      blockers.push(`[${f.severity}] ${f.rule} in ${f.path}:${f.line} — ${f.message}`);
    } else {
      warnings.push(`[${f.severity}] ${f.rule} in ${f.path}:${f.line} — ${f.message}`);
    }
  }
  for (const f of sbom?.findings ?? []) {
    counts[f.severity]++;
    if (f.severity === 'critical' || f.severity === 'high') {
      blockers.push(`[${f.severity}] ${f.rule} in ${f.manifest} — ${f.detail}`);
    } else {
      warnings.push(`[${f.severity}] ${f.rule} in ${f.manifest} — ${f.detail}`);
    }
  }

  if (input.quality) {
    const gate = checkPublishQualityGate(input.quality);
    for (const failure of gate.failures) blockers.push(`quality-gate: ${failure}`);
  }

  let needsHuman = false;
  for (const action of input.actions ?? []) {
    if (!DANGEROUS_CAPABILITIES.has(action)) continue;
    const approval = input.humanApproval;
    const approved =
      approval &&
      approval.approvedBy.trim() &&
      !AGENT_PERMISSION_MATRIX[approval.approvedBy.trim()] &&
      approval.actions.includes(action);
    if (!approved) {
      needsHuman = true;
      blockers.push(`Dangerous action "${action}" has no named human approval for this publish.`);
    }
  }

  return {
    verdict: blockers.length === 0 ? 'approve' : needsHuman && blockers.every((b) => b.includes('human approval')) ? 'needs-human-approval' : 'block',
    blockers,
    warnings,
    counts,
    reviewerIndependent,
  };
}

// ── DR: restore-verify a backup copy ─────────────────────────────────

export interface RestoreVerifyResult {
  ok: boolean;
  integrity: string;
  bytes: number;
  sha256: string;
  tableCounts: Record<string, number>;
  totalRows: number;
  /** Tables the caller required that are absent from the copy. */
  missingTables: string[];
  /** True only when the copy was opened read-write as a restored DB. */
  restoredWritable: boolean;
  error: string | null;
}

/**
 * Disaster-recovery restore verification for a backup produced by
 * db/backup.ts runBackupDrill / scripts/db-backup-drill.mjs: open the
 * copy as the restored database (read-write, on a throwaway path the
 * caller owns), run integrity_check, require expected tables, count
 * rows, and prove writability with a probe table that is dropped
 * again. Never point this at the live DB path. Corrupt/missing copies
 * return ok:false with the error, they do not throw.
 */
export function verifyRestoredBackup(
  restoredPath: string,
  options: { requiredTables?: string[]; expectedSha256?: string } = {},
): RestoreVerifyResult {
  const base: RestoreVerifyResult = {
    ok: false, integrity: 'unknown', bytes: 0, sha256: '',
    tableCounts: {}, totalRows: 0, missingTables: [], restoredWritable: false, error: null,
  };
  try {
    const bytes = fs.readFileSync(restoredPath);
    base.bytes = bytes.length;
    base.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (options.expectedSha256 && options.expectedSha256 !== base.sha256) {
      return { ...base, error: 'sha256 mismatch: backup copy does not match the recorded drill hash.' };
    }
    const db = new DatabaseSync(restoredPath);
    try {
      const row = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
      base.integrity = String(row ? Object.values(row)[0] : 'unknown');
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all() as Array<{ name: string }>;
      for (const { name } of tables) {
        const n = Number(
          (db.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get() as { n: number }).n,
        );
        base.tableCounts[name] = n;
        base.totalRows += n;
      }
      base.missingTables = (options.requiredTables ?? []).filter(
        (t) => !(t in base.tableCounts),
      );
      // Writability probe: a restored DB must accept writes, not just reads.
      db.exec('CREATE TABLE IF NOT EXISTS __restore_verify_probe (id INTEGER)');
      db.prepare('INSERT INTO __restore_verify_probe (id) VALUES (1)').run();
      db.exec('DROP TABLE __restore_verify_probe');
      base.restoredWritable = true;
    } finally {
      db.close();
    }
    base.ok =
      base.integrity === 'ok' && base.missingTables.length === 0 && base.restoredWritable;
    if (!base.ok && !base.error) {
      base.error =
        base.integrity !== 'ok'
          ? `integrity_check: ${base.integrity}`
          : `missing required tables: ${base.missingTables.join(', ')}`;
    }
    return base;
  } catch (err) {
    return { ...base, error: err instanceof Error ? err.message : String(err) };
  }
}
