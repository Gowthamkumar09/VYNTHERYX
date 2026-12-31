import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Durable token-usage accounting (migration v7), extracted from
 * repositories.ts so that file stays split. VyntheryxStore delegates
 * here; see gateway.ts for how rows are written and budgets enforced.
 */

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

/**
 * One successful provider call, persisted for restart-safe token
 * accounting (migration v7). Cost is always an estimate from the
 * gateway's indicative rate table — free tiers often cost $0 — and
 * is labelled as such everywhere it is exposed. No prompt or
 * response text is ever stored here.
 */
export interface TokenUsageEventInput {
  workspaceId: string | null;
  providerId: string;
  providerName: string;
  providerType: string;
  model: string;
  /** Agent attribution; 'unattributed' when the caller did not name one. */
  agentId: string;
  /** Calling surface, e.g. 'gateway', 'orchestrator', 'cognitive'. */
  source: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
  latencyMs: number;
}

export interface TokenUsageTotals {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  estimatedCostUsd: number;
  /** Always true: rates are indicative, not provider billing truth. */
  costIsEstimate: true;
  firstAt: string | null;
  lastAt: string | null;
}

export interface TokenUsageAgentAggregate {
  agentId: string;
  source: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costIsEstimate: true;
  lastAt: string | null;
}

export interface TokenUsageProviderAggregate {
  providerId: string;
  providerName: string;
  providerType: string;
  model: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costIsEstimate: true;
  lastAt: string | null;
}

export function recordTokenUsage(db: DatabaseSync, input: TokenUsageEventInput): void {
  const clean = (v: string, fallback: string) =>
    (v || fallback).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) || fallback;
  const clampInt = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
  db
    .prepare(
      `INSERT INTO token_usage_events
         (id, workspace_id, provider_id, provider_name, provider_type, model,
          agent_id, source, tokens_in, tokens_out, estimated_cost_usd,
          cost_is_estimate, latency_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      newId('usage'),
      input.workspaceId || null,
      clean(input.providerId, ''),
      clean(input.providerName, ''),
      clean(input.providerType, ''),
      clean(input.model, ''),
      clean(input.agentId, 'unattributed'),
      clean(input.source, 'gateway'),
      clampInt(input.tokensIn),
      clampInt(input.tokensOut),
      Number.isFinite(input.estimatedCostUsd)
        ? Math.max(0, input.estimatedCostUsd)
        : 0,
      clampInt(input.latencyMs),
      nowIso(),
    );
}

/** Durable totals; workspaceId null/omitted = all workspaces (host-wide). */
export function getTokenUsageTotals(db: DatabaseSync, workspaceId?: string | null): TokenUsageTotals {
  const row = (
    workspaceId
      ? db
          .prepare(
            `SELECT COUNT(*) AS calls,
                    COALESCE(SUM(tokens_in), 0) AS tokens_in,
                    COALESCE(SUM(tokens_out), 0) AS tokens_out,
                    COALESCE(SUM(estimated_cost_usd), 0) AS cost,
                    MIN(created_at) AS first_at, MAX(created_at) AS last_at
             FROM token_usage_events WHERE workspace_id = ?`,
          )
          .get(workspaceId)
      : db
          .prepare(
            `SELECT COUNT(*) AS calls,
                    COALESCE(SUM(tokens_in), 0) AS tokens_in,
                    COALESCE(SUM(tokens_out), 0) AS tokens_out,
                    COALESCE(SUM(estimated_cost_usd), 0) AS cost,
                    MIN(created_at) AS first_at, MAX(created_at) AS last_at
             FROM token_usage_events`,
          )
          .get()
  ) as Record<string, unknown>;
  const tokensIn = Number(row.tokens_in ?? 0);
  const tokensOut = Number(row.tokens_out ?? 0);
  return {
    calls: Number(row.calls ?? 0),
    tokensIn,
    tokensOut,
    totalTokens: tokensIn + tokensOut,
    estimatedCostUsd: Number(Number(row.cost ?? 0).toFixed(6)),
    costIsEstimate: true,
    firstAt: row.first_at ? String(row.first_at) : null,
    lastAt: row.last_at ? String(row.last_at) : null,
  };
}

/** Per-agent (and calling-source) durable aggregation, costliest first. */
export function listTokenUsageByAgent(
  db: DatabaseSync,
  workspaceId?: string | null,
  limit = 100,
): TokenUsageAgentAggregate[] {
  const capped = Math.min(500, Math.max(1, Math.floor(limit) || 100));
  const sql = `SELECT agent_id, source, COUNT(*) AS calls,
                  COALESCE(SUM(tokens_in), 0) AS tokens_in,
                  COALESCE(SUM(tokens_out), 0) AS tokens_out,
                  COALESCE(SUM(estimated_cost_usd), 0) AS cost,
                  MAX(created_at) AS last_at
               FROM token_usage_events
               ${workspaceId ? 'WHERE workspace_id = ?' : ''}
               GROUP BY agent_id, source
               ORDER BY cost DESC, calls DESC
               LIMIT ?`;
  const rows = (
    workspaceId
      ? db.prepare(sql).all(workspaceId, capped)
      : db.prepare(sql).all(capped)
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const tokensIn = Number(r.tokens_in ?? 0);
    const tokensOut = Number(r.tokens_out ?? 0);
    return {
      agentId: String(r.agent_id || 'unattributed'),
      source: String(r.source || 'gateway'),
      calls: Number(r.calls ?? 0),
      tokensIn,
      tokensOut,
      totalTokens: tokensIn + tokensOut,
      estimatedCostUsd: Number(Number(r.cost ?? 0).toFixed(6)),
      costIsEstimate: true as const,
      lastAt: r.last_at ? String(r.last_at) : null,
    };
  });
}

/** Per-provider/model durable aggregation, costliest first. */
export function listTokenUsageByProvider(
  db: DatabaseSync,
  workspaceId?: string | null,
  limit = 100,
): TokenUsageProviderAggregate[] {
  const capped = Math.min(500, Math.max(1, Math.floor(limit) || 100));
  const sql = `SELECT provider_id, provider_name, provider_type, model,
                  COUNT(*) AS calls,
                  COALESCE(SUM(tokens_in), 0) AS tokens_in,
                  COALESCE(SUM(tokens_out), 0) AS tokens_out,
                  COALESCE(SUM(estimated_cost_usd), 0) AS cost,
                  MAX(created_at) AS last_at
               FROM token_usage_events
               ${workspaceId ? 'WHERE workspace_id = ?' : ''}
               GROUP BY provider_id, provider_name, provider_type, model
               ORDER BY cost DESC, calls DESC
               LIMIT ?`;
  const rows = (
    workspaceId
      ? db.prepare(sql).all(workspaceId, capped)
      : db.prepare(sql).all(capped)
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const tokensIn = Number(r.tokens_in ?? 0);
    const tokensOut = Number(r.tokens_out ?? 0);
    return {
      providerId: String(r.provider_id ?? ''),
      providerName: String(r.provider_name ?? ''),
      providerType: String(r.provider_type ?? ''),
      model: String(r.model ?? ''),
      calls: Number(r.calls ?? 0),
      tokensIn,
      tokensOut,
      totalTokens: tokensIn + tokensOut,
      estimatedCostUsd: Number(Number(r.cost ?? 0).toFixed(6)),
      costIsEstimate: true as const,
      lastAt: r.last_at ? String(r.last_at) : null,
    };
  });
}

