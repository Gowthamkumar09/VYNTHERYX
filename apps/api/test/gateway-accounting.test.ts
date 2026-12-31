import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ModelGateway, TokenBudgetExceededError } from '../src/ai/gateway.js';
import type { ProviderAdapter } from '../src/ai/types.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import { SecretVault } from '../src/security/vault.js';

const emptyProviders: AppConfig['envProviders'] = {
  groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

/** Adapter returning fixed usage; records every provider call. */
function fakeAdapter(calls: string[], tokensIn = 400, tokensOut = 400): ProviderAdapter {
  return {
    async generate(provider) {
      calls.push(provider.id);
      return {
        text: '{"ok":true}', thoughtSummary: '', toolCalls: [],
        tokensIn, tokensOut, latencyMs: 3, model: provider.defaultModel,
      };
    },
    async testConnection() { return { ok: true, latencyMs: 1, message: 'ok' }; },
  };
}

function gatewayFor(store: VyntheryxStore, limit: number, calls: string[],
                    tokensIn?: number, tokensOut?: number) {
  const config = loadConfig({
    dbPath: ':memory:',
    tokenBudgetLimit: limit,
    envProviders: { ...emptyProviders, groqApiKey: 'test-key' },
  });
  return new ModelGateway(store, config, { openai: fakeAdapter(calls, tokensIn, tokensOut) });
}

function tempDbPath(): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyn-acct-'));
  return { dir, dbPath: path.join(dir, 'acct.db') };
}

describe('gateway durable token accounting', () => {
  it('persists per-call usage and the budget hard stop survives a restart', async () => {
    const { dir, dbPath } = tempDbPath();
    try {
      // Process 1: one attributed call (800 tokens), limit 850.
      const calls1: string[] = [];
      const db1 = openDatabase(dbPath);
      const store1 = new VyntheryxStore(db1, new SecretVault(crypto.randomBytes(32)));
      const ws = store1.bootstrapDefaults();
      const gw1 = gatewayFor(store1, 850, calls1);
      await gw1.generate({
        messages: [{ role: 'user', content: 'hi' }], maxTokens: 100,
        workspaceId: ws.id, agentId: 'backend-agent', source: 'orchestrator',
      });
      assert.equal(calls1.length, 1);
      const row = db1.prepare('SELECT * FROM token_usage_events').get() as Record<string, unknown>;
      assert.equal(row.workspace_id, ws.id);
      assert.equal(row.provider_id, 'env_groq');
      assert.equal(row.model, 'openai/gpt-oss-120b');
      assert.equal(row.agent_id, 'backend-agent');
      assert.equal(row.source, 'orchestrator');
      assert.equal(row.tokens_in, 400);
      assert.equal(row.tokens_out, 400);
      assert.equal(row.cost_is_estimate, 1);
      assert.ok(Number(row.estimated_cost_usd) > 0);
      assert.ok(String(row.created_at).length > 0);
      db1.close();

      // Process 2 (simulated restart): fresh gateway, same DB file.
      // Durable total (800) + next estimate (>50) exceeds 850, so the
      // call must be blocked before any provider call.
      const calls2: string[] = [];
      const db2 = openDatabase(dbPath);
      try {
        const store2 = new VyntheryxStore(db2, new SecretVault(crypto.randomBytes(32)));
        const gw2 = gatewayFor(store2, 850, calls2);
        const status = gw2.getTokenBudgetStatus();
        assert.equal(status.accounting, 'durable-sqlite');
        assert.equal(status.usedTokens, 800);
        assert.equal(status.durableUsedTokens, 800);
        assert.equal(status.processUsedTokens, 0);
        await assert.rejects(
          gw2.generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 }),
          (err: unknown) => err instanceof TokenBudgetExceededError && err.statusCode === 429,
        );
        assert.equal(calls2.length, 0, 'no provider call after restart hard stop');
        // Raising the limit unblocks; accounting keeps accumulating.
        const gw3 = gatewayFor(store2, 10_000, calls2);
        await gw3.generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 });
        assert.equal(calls2.length, 1);
        assert.equal(gw3.getTokenBudgetStatus().usedTokens, 1600);
      } finally {
        db2.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('aggregates estimated cost per agent from durable rows after restart', async () => {
    const { dir, dbPath } = tempDbPath();
    try {
      const calls: string[] = [];
      const db = openDatabase(dbPath);
      const store = new VyntheryxStore(db, new SecretVault(crypto.randomBytes(32)));
      const ws = store.bootstrapDefaults();
      // backend-agent: 2 calls x (1000 in, 500 out); unattributed: 1 call.
      const gwBig = gatewayFor(store, 0, calls, 1000, 500);
      await gwBig.generate({
        messages: [{ role: 'user', content: 'a' }],
        workspaceId: ws.id, agentId: 'backend-agent', source: 'orchestrator',
      });
      await gwBig.generateJson({
        messages: [{ role: 'user', content: 'b' }],
        jsonSchema: { type: 'object', required: ['ok'] },
        workspaceId: ws.id, agentId: 'backend-agent', source: 'orchestrator',
      });
      const gwSmall = gatewayFor(store, 0, calls, 100, 50);
      await gwSmall.generate({
        messages: [{ role: 'user', content: 'c' }], workspaceId: ws.id,
        agentId: 'testing-agent', source: 'cognitive',
      });
      await gwSmall.generate({ messages: [{ role: 'user', content: 'd' }] });
      db.close();

      // Fresh process: aggregation must come from SQLite, not telemetry.
      const db2 = openDatabase(dbPath);
      try {
        const store2 = new VyntheryxStore(db2, new SecretVault(crypto.randomBytes(32)));
        const gw = gatewayFor(store2, 0, []);
        const metrics = gw.getUsageMetrics();
        assert.equal(metrics.accounting, 'durable-sqlite');
        assert.equal(metrics.pricing, 'estimate');
        assert.match(metrics.pricingNote, /Not provider billing truth/);
        assert.equal(metrics.durable?.calls, 4);
        assert.equal(metrics.durable?.totalTokens, 2 * 1500 + 2 * 150);
        assert.equal(metrics.durable?.costIsEstimate, true);
        const backend = metrics.byAgent.find((a) => a.agentId === 'backend-agent');
        assert.ok(backend);
        assert.equal(backend.calls, 2);
        assert.equal(backend.tokensIn, 2000);
        assert.equal(backend.tokensOut, 1000);
        assert.equal(backend.source, 'orchestrator');
        assert.equal(backend.costIsEstimate, true);
        assert.ok(backend.estimatedCostUsd > 0);
        const testing = metrics.byAgent.find((a) => a.agentId === 'testing-agent');
        assert.equal(testing?.calls, 1);
        assert.ok((backend?.estimatedCostUsd ?? 0) > (testing?.estimatedCostUsd ?? 0));
        const unattributed = metrics.byAgent.find((a) => a.agentId === 'unattributed');
        assert.equal(unattributed?.calls, 1, 'unattributed calls are still recorded');
        assert.equal(unattributed?.source, 'gateway');
        // Workspace-scoped totals exclude other workspaces' rows.
        const other = store2.createWorkspace({ name: 'Other', description: '' });
        assert.equal(store2.getTokenUsageTotals(other.id).calls, 0);
        assert.equal(store2.getTokenUsageTotals(ws.id).calls, 4);
        const byProvider = store2.listTokenUsageByProvider(ws.id);
        assert.equal(byProvider[0]?.providerId, 'env_groq');
        assert.equal(byProvider[0]?.calls, 4);
      } finally {
        db2.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migration v7 is additive: pre-existing rows survive its application', () => {
    const { dir, dbPath } = tempDbPath();
    try {
      const db = openDatabase(dbPath);
      const store = new VyntheryxStore(db, new SecretVault(crypto.randomBytes(32)));
      const ws = store.bootstrapDefaults();
      // Simulate a pre-v7 database: drop the new table + its marker.
      db.exec('DROP TABLE token_usage_events');
      db.prepare('DELETE FROM schema_migrations WHERE version = 7').run();
      db.close();

      const db2 = openDatabase(dbPath);
      try {
        const store2 = new VyntheryxStore(db2, new SecretVault(crypto.randomBytes(32)));
        assert.equal(store2.getWorkspace(ws.id)?.id, ws.id, 'workspace row preserved');
        assert.equal(store2.getTokenUsageTotals().calls, 0);
        const versions = db2
          .prepare('SELECT version FROM schema_migrations ORDER BY version')
          .all() as Array<{ version: number }>;
        assert.equal(versions[versions.length - 1].version, 7);
      } finally {
        db2.close();
      }
      // Reopening again is a no-op (idempotent).
      const db3 = openDatabase(dbPath);
      db3.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to labelled per-process accounting without a durable store', async () => {
    const calls: string[] = [];
    const config = loadConfig({
      dbPath: ':memory:',
      tokenBudgetLimit: 850,
      envProviders: { ...emptyProviders, groqApiKey: 'test-key' },
    });
    const store = {
      getProviderSecret: () => null,
      getDefaultProviderSecret: () => null,
      listProviders: () => [],
      listWorkspaces: () => [],
    };
    const gw = new ModelGateway(store as never, config, { openai: fakeAdapter(calls) });
    await gw.generate({
      messages: [{ role: 'user', content: 'hi' }], maxTokens: 100,
      agentId: 'backend-agent', source: 'orchestrator',
    });
    const status = gw.getTokenBudgetStatus();
    assert.equal(status.accounting, 'per-process');
    assert.equal(status.usedTokens, 800);
    assert.equal(status.durableUsedTokens, null);
    const metrics = gw.getUsageMetrics();
    assert.equal(metrics.durable, null);
    assert.equal(metrics.byAgent[0]?.agentId, 'backend-agent');
    await assert.rejects(
      gw.generate({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 }),
      TokenBudgetExceededError,
    );
    assert.equal(calls.length, 1);
  });
});
