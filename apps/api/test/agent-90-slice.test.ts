import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildAgentInputs, runAllAgents } from '../src/engine/all-agents.js';
import { formatFailureTrace, hasStackFrame } from '../src/engine/failure-traces.js';
import { agentForLanguage, scoreScoutItems, scoutQueryFor } from '../src/engine/issue-scout.js';
import { runLlmReasoning } from '../src/engine/llm-reasoning.js';
import {
  clearRouteLatency, readPersistedRouteLatency, recordRouteLatency,
  routeLatencySources,
} from '../src/engine/route-latency.js';

const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..');

test('failure traces carry real stack frames and redact secrets', () => {
  const err = new Error('boom Bearer abcdefghijklmnop');
  const trace = formatFailureTrace('task', err);
  assert.ok(hasStackFrame(trace), 'real frames present');
  assert.ok(!trace.includes('abcdefghijklmnop'), 'token redacted');
  assert.match(trace, /\[redacted\]/);
});

test('route latency records, persists and groups by route', () => {
  clearRouteLatency();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lat-'));
  for (let i = 0; i < 6; i++) {
    recordRouteLatency({ route: '/api/v1/health', method: 'GET', status: 200, elapsedMs: 10 + i }, dir);
  }
  recordRouteLatency({ route: '/api/v1/agents', method: 'GET', status: 200, elapsedMs: 42 }, dir);
  const persisted = readPersistedRouteLatency(dir);
  assert.equal(persisted.length, 7);
  const sources = routeLatencySources(persisted);
  assert.match(sources[0].label, /all API routes/);
  assert.equal(sources[0].samples.length, 7);
  assert.ok(sources.some((s) => s.label.includes('/api/v1/health') && s.samples.length === 6));
  // Performance agent input now includes measured route sources.
  const inputs = buildAgentInputs(rootDir, {});
  const perfSources = inputs['performance-agent'].input.sources as Array<{ label: string }>;
  assert.ok(perfSources.some((s) => /route latency/.test(s.label)), 'route latency fed to performance agent');
  clearRouteLatency();
});

test('scout routes C/Java/C++ work to language agents', () => {
  assert.equal(agentForLanguage('C'), 'c-engineer');
  assert.equal(agentForLanguage('Java'), 'java-engineer');
  assert.equal(agentForLanguage('C++'), 'cpp-engineer');
  assert.match(scoutQueryFor('Java'), /language:Java/);
  const item = {
    number: 3, title: 'Fix null deref', html_url: 'https://github.com/acme/c/issues/3',
    repository_url: 'https://api.github.com/repos/acme/c',
    labels: [{ name: 'good first issue' }], comments: 0,
    updated_at: new Date().toISOString(), body: 'x'.repeat(300), assignees: [],
  };
  const [scored] = scoreScoutItems([item] as never, Date.now(), 'C');
  assert.equal(scored.language, 'C');
  assert.equal(scored.assignedAgent, 'c-engineer');
  // External work reaches the c-engineer sweep input, labelled honestly.
  const inputs = buildAgentInputs(rootDir, {
    externalWork: [{ slug: 'c-engineer', title: 'Fix null deref', url: item.html_url, language: 'C' }],
  });
  assert.match(inputs['c-engineer'].inputSource, /scouted external C issue/);
});

test('LLM reasoning verdict is grounded; failure never invents one', async () => {
  const gateway = {
    generateJson: async () => ({
      data: {
        summary: 'Evidence thin.', verdict: 'insufficient-evidence', confidence: 0.4,
        risks: [], nextSteps: ['collect evidence'],
      },
      raw: { tokensIn: 10, tokensOut: 5 },
    }),
  };
  const ok = await runLlmReasoning(gateway as never, 'product-strategist', '{"score":33}', 'ctx');
  assert.equal(ok.verdict?.verdict, 'insufficient-evidence');
  const failing = { generateJson: async () => { throw new Error('429 rate limit'); } };
  const bad = await runLlmReasoning(failing as never, 'research-agent', '{}', 'ctx');
  assert.equal(bad.verdict, null);
  assert.match(bad.error ?? '', /429/);
});

test('sweep enriches generative/product/research with LLM verdicts', async () => {
  const gateway = {
    generateJson: async () => ({
      data: {
        summary: 'Grounded judgement.', verdict: 'revise', confidence: 0.7,
        risks: [], nextSteps: ['tighten schema'],
      },
      raw: { tokensIn: 1, tokensOut: 1 },
    }),
  };
  const results = await runAllAgents(rootDir, {
    candidateTitle: 'test', gateway: gateway as never,
    llmSlugs: ['generative-ai-engineer', 'product-strategist', 'research-agent'],
    llmMaxCalls: 3,
  });
  for (const slug of ['generative-ai-engineer', 'product-strategist', 'research-agent']) {
    const r = results.find((x) => x.slug === slug);
    assert.match(r?.summary ?? '', /LLM reasoning: verdict=revise/, slug);
  }
});
