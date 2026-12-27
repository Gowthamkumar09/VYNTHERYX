/**
 * Mission Control approval + execution queue.
 *
 * Planning alone never runs anything. An operator approves a planned
 * mission, which moves planned -> approved -> queued (both transitions
 * audited). The daily engineering engine claims queued missions, runs
 * their tasks through the normal guardrails/debate/scanner/test pipeline,
 * and records running -> done/failed (or back to queued when only a
 * slice fit in the daily budget).
 *
 * Persistence: reports/missions/queue.json + audit.jsonl. In GitHub
 * Actions the queue file is committed with the daily report, so progress
 * survives. On Render free tier the disk is ephemeral, so approval also
 * bridges to a GitHub issue (see routes/advanced.ts) that the daily
 * issue-driven queue picks up even if Render restarts. Audit notes are
 * redacted; no secret values are stored.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IssueCategory } from '@vyntheryx/shared';
import {
  planMission,
  redactAdvancedText,
  type MissionPlan,
} from './advanced.js';

export type MissionStatus =
  | 'planned'
  | 'approved'
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'rejected'
  | 'cancelled';

export interface MissionAuditEvent {
  ts: string;
  from: MissionStatus | null;
  to: MissionStatus;
  note: string;
}

export interface MissionRecord {
  id: string;
  goal: string;
  plan: MissionPlan;
  status: MissionStatus;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  /** Index of the next plan task the daily engine should run. */
  nextTaskIndex: number;
  issue: { number: number; url: string; created: boolean } | null;
  executionNote: string;
  audit: MissionAuditEvent[];
}

const ALLOWED: Record<MissionStatus, MissionStatus[]> = {
  planned: ['approved', 'rejected', 'cancelled'],
  approved: ['queued', 'cancelled'],
  queued: ['running', 'cancelled', 'failed'],
  running: ['done', 'failed', 'queued'],
  done: [],
  failed: ['queued', 'cancelled'],
  rejected: [],
  cancelled: [],
};

export function missionQueuePath(reportsDir: string): string {
  return path.join(reportsDir, 'missions', 'queue.json');
}
export function missionAuditPath(reportsDir: string): string {
  return path.join(reportsDir, 'missions', 'audit.jsonl');
}

export function loadMissions(reportsDir: string): MissionRecord[] {
  try {
    const raw = fs.readFileSync(missionQueuePath(reportsDir), 'utf8');
    const parsed = JSON.parse(raw) as { missions?: MissionRecord[] };
    return Array.isArray(parsed.missions) ? parsed.missions.slice(0, 200) : [];
  } catch {
    return [];
  }
}

function saveMissions(reportsDir: string, missions: MissionRecord[]): void {
  const file = missionQueuePath(reportsDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ missions }, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function appendAudit(
  reportsDir: string,
  missionId: string,
  event: MissionAuditEvent,
): void {
  try {
    const file = missionAuditPath(reportsDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(
      file,
      `${JSON.stringify({ missionId, ...event })}\n`,
      'utf8',
    );
  } catch {
    // Audit file is best-effort; the embedded audit trail still saves.
  }
}

function applyTransition(
  reportsDir: string,
  missions: MissionRecord[],
  record: MissionRecord,
  to: MissionStatus,
  note: string,
  patch: Partial<MissionRecord> = {},
): MissionRecord {
  if (!ALLOWED[record.status].includes(to)) {
    throw new Error(
      `Mission ${record.id} cannot move ${record.status} -> ${to}`,
    );
  }
  const event: MissionAuditEvent = {
    ts: new Date().toISOString(),
    from: record.status,
    to,
    note: redactAdvancedText(note).slice(0, 300),
  };
  Object.assign(record, patch, {
    status: to,
    updatedAt: event.ts,
    audit: [...record.audit, event].slice(-50),
  });
  appendAudit(reportsDir, record.id, event);
  saveMissions(reportsDir, missions);
  return record;
}

export function createMission(
  reportsDir: string,
  goal: string,
): MissionRecord {
  const plan = planMission(goal);
  if (!plan.goal) throw new Error('Mission goal is required');
  const missions = loadMissions(reportsDir);
  // Dedupe: an identical active goal returns the existing mission
  // instead of queueing a vague duplicate (#51-54 style pile-up).
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const existing = missions.find(
    (m) =>
      ['planned', 'approved', 'queued', 'running'].includes(m.status) &&
      norm(m.goal) === norm(plan.goal),
  );
  if (existing) return existing;
  const now = new Date().toISOString();
  const record: MissionRecord = {
    id: crypto.randomUUID(),
    goal: plan.goal,
    plan,
    status: 'planned',
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    nextTaskIndex: 0,
    issue: null,
    executionNote: 'Planned only. Operator approval required before execution.',
    audit: [
      { ts: now, from: null, to: 'planned', note: 'Mission planned by operator.' },
    ],
  };
  missions.unshift(record);
  appendAudit(reportsDir, record.id, record.audit[0]);
  saveMissions(reportsDir, missions.slice(0, 200));
  return record;
}

export function getMission(
  reportsDir: string,
  id: string,
): MissionRecord | null {
  return loadMissions(reportsDir).find((m) => m.id === id) ?? null;
}

/** planned -> approved -> queued, both steps audited. */
export function approveMission(
  reportsDir: string,
  id: string,
): MissionRecord {
  const missions = loadMissions(reportsDir);
  const record = missions.find((m) => m.id === id);
  if (!record) throw new Error(`Mission not found: ${id}`);
  applyTransition(reportsDir, missions, record, 'approved', 'Operator approved mission.', {
    approvedAt: new Date().toISOString(),
  });
  return applyTransition(
    reportsDir,
    missions,
    record,
    'queued',
    'Queued for daily execution engine (guardrails/debate/scanner/tests decide shipping).',
    { executionNote: 'Approved and queued. Daily engine will claim it.' },
  );
}

export function transitionMission(
  reportsDir: string,
  id: string,
  to: MissionStatus,
  note: string,
  patch: Partial<MissionRecord> = {},
): MissionRecord {
  const missions = loadMissions(reportsDir);
  const record = missions.find((m) => m.id === id);
  if (!record) throw new Error(`Mission not found: ${id}`);
  return applyTransition(reportsDir, missions, record, to, note, patch);
}

export function attachMissionIssue(
  reportsDir: string,
  id: string,
  issue: { number: number; url: string; created: boolean } | null,
  note: string,
): MissionRecord | null {
  const missions = loadMissions(reportsDir);
  const record = missions.find((m) => m.id === id);
  if (!record) return null;
  record.issue = issue;
  record.executionNote = redactAdvancedText(note).slice(0, 300);
  record.updatedAt = new Date().toISOString();
  saveMissions(reportsDir, missions);
  return record;
}

/** Claim up to `max` queued missions (queued -> running), oldest first. */
export function claimQueuedMissions(
  reportsDir: string,
  max: number,
): MissionRecord[] {
  if (max <= 0) return [];
  const missions = loadMissions(reportsDir);
  const claimed: MissionRecord[] = [];
  for (const record of [...missions].reverse()) {
    if (claimed.length >= max) break;
    if (record.status !== 'queued') continue;
    applyTransition(
      reportsDir,
      missions,
      record,
      'running',
      'Daily engine claimed mission.',
      { executionNote: 'Running in daily engine.' },
    );
    claimed.push(record);
  }
  return claimed;
}

export function missionCounts(
  reportsDir: string,
): Record<MissionStatus, number> {
  const counts = {
    planned: 0, approved: 0, queued: 0, running: 0,
    done: 0, failed: 0, rejected: 0, cancelled: 0,
  } as Record<MissionStatus, number>;
  for (const m of loadMissions(reportsDir)) counts[m.status]++;
  return counts;
}

export interface MissionExecutionTask {
  repoFullName: string;
  title: string;
  category: IssueCategory;
  priority: 'critical' | 'high' | 'medium' | 'low';
  assignedAgent: string;
  problem: string;
  expectedBehavior: string;
  acceptanceCriteria: string[];
  targetFiles: string[];
  missionId: string;
  missionTaskIndex: number;
}

const CATEGORIES = new Set<string>([
  'bug', 'enhancement', 'security', 'performance', 'documentation',
  'testing', 'feature', 'maintenance', 'agent-improvement', 'automation',
]);

function targetFilesFor(task: { title: string; category: string; agent: string }): string[] {
  const text = `${task.title} ${task.category} ${task.agent}`.toLowerCase();
  if (/security|auth|token|secret/.test(text)) {
    return ['apps/api/src/app.ts', 'apps/api/test/security.test.ts'];
  }
  if (/website|ui|dashboard|page|frontend|mobile|speed/.test(text)) {
    return ['apps/web/src/App.tsx', 'apps/api/test/web-speed.test.ts'];
  }
  if (/test|coverage|quality/.test(text)) {
    return ['apps/api/test/advanced.test.ts'];
  }
  if (/document|readme|release notes/.test(text)) {
    return ['README.md', 'docs/ADVANCED_FEATURES.md'];
  }
  return ['apps/api/src/engine/advanced.ts', 'apps/api/test/advanced.test.ts'];
}

/**
 * Convert the next slice of an approved mission's plan into daily-engine
 * tasks. Research/documentation stages still become concrete, testable
 * patch tasks; guardrails + debate + scanner + full tests decide shipping.
 */
export function missionExecutionTasks(
  record: MissionRecord,
  mainRepoFullName: string,
  maxTasks: number,
): MissionExecutionTask[] {
  return record.plan.tasks
    .slice(record.nextTaskIndex, record.nextTaskIndex + Math.max(0, maxTasks))
    .map((task, offset) => {
      const index = record.nextTaskIndex + offset;
      const criteria = [...task.acceptanceCriteria];
      while (criteria.length < 2) {
        criteria.push('Full executed test suite passes; no unverified claims.');
      }
      return {
        repoFullName: mainRepoFullName,
        title: `[Mission] ${task.title}`.slice(0, 180),
        category: (CATEGORIES.has(task.category)
          ? task.category
          : 'feature') as IssueCategory,
        priority: task.priority,
        assignedAgent: task.agent,
        problem:
          `Operator-approved mission: ${record.goal}. ` +
          `Stage ${index + 1}/${record.plan.tasks.length}: ${task.title}. ` +
          'Execute the smallest verified slice of this stage in the main repo only; ' +
          'never touch workflow files or secret handling.',
        expectedBehavior: criteria.join(' '),
        acceptanceCriteria: criteria,
        targetFiles: targetFilesFor(task),
        missionId: record.id,
        missionTaskIndex: index,
      };
    });
}
