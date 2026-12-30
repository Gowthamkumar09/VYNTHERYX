import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { EmbeddingService } from '../src/ai/embeddings.js';
import { ModelGateway } from '../src/ai/gateway.js';
import type {
  GenerateOptions,
  GenerateResult,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedProvider,
} from '../src/ai/types.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase } from '../src/db/connection.js';
import { VyntheryxStore } from '../src/db/repositories.js';
import { CognitiveEngine } from '../src/engine/cognitive-engine.js';
import {
  MultiAgentOrchestrator,
  sanitizeTaskDag,
} from '../src/engine/orchestrator.js';
import { ThinkSpaceAI } from '../src/engine/thinkspace-ai.js';
import { SecretVault } from '../src/security/vault.js';
import { ToolRegistry } from '../src/tools/registry.js';

// Hermetic config: in CI the daily workflow exports real provider keys,
// and the smart router would send these tests to a live model (which
// returned 3 expansion nodes instead of the adapter's 2). Clearing
// envProviders keeps the DeterministicTestAdapter the only provider.
const emptyProviders: AppConfig['envProviders'] = {
  groqApiKey: '', groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: 'openai/gpt-oss-120b', geminiApiKey: '', openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1', anthropicApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
};

class DeterministicTestAdapter implements ProviderAdapter {
  async testConnection(): Promise<ProviderTestResult> {
    return { ok: true, latencyMs: 5, message: 'Test adapter connected' };
  }

  async generate(
    _provider: ResolvedProvider,
    options: GenerateOptions,
  ): Promise<GenerateResult> {
    const sys = options.systemInstruction || '';
    const lastMsg = options.messages[options.messages.length - 1];

    if (sys.includes('Intent & Constraint Analyzer')) {
      return {
        text: JSON.stringify({
          recommendedMode: 'engineering',
          complexity: 'technical',
          riskLevel: 'low',
          needsClarification: false,
          clarificationQuestion: '',
          constraints: ['Deterministic calculation'],
          missingInformation: [],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 15,
        tokensOut: 20,
        latencyMs: 3,
        model: options.model,
      };
    }

    if (sys.includes('Cognitive Decomposition Planner')) {
      return {
        text: JSON.stringify({
          objectiveSummary: 'Compute compound throughput and verify bounds',
          subGoals: ['Evaluate arithmetic expression via tool', 'Synthesize answer'],
          approachesCompared: [
            {
              approach: 'Tool-verified calculation',
              pros: 'Exact arithmetic',
              cons: 'Requires tool invocation',
              feasibility: 'High',
            },
          ],
          potentialFailures: ['Arithmetic hallucination if tool skipped'],
          recommendedTools: ['calculator_eval'],
          needsCritique: true,
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 25,
        tokensOut: 30,
        latencyMs: 5,
        model: options.model,
      };
    }

    if (sys.includes('Adversarial Verification Layer')) {
      return {
        text: 'Verified arithmetic against tool result; no gaps found.',
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 20,
        tokensOut: 15,
        latencyMs: 4,
        model: options.model,
      };
    }

    if (sys.includes('Consolidation') || sys.includes('long-term workspace memory')) {
      return {
        text: JSON.stringify({
          shouldStore: true,
          title: 'Verified Throughput Calculation',
          kind: 'fact',
          content: 'Computed exact throughput of 480 req/s.',
          tags: ['throughput', 'capacity'],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 20,
        tokensOut: 20,
        latencyMs: 4,
        model: options.model,
      };
    }

    if (sys.includes('ThinkSpace Synthesizer')) {
      return {
        text: JSON.stringify({
          title: 'Unified Architecture Synthesis',
          content: 'Combined hypothesis and constraints into a single resilient design.',
          edgeLabel: 'synthesizes',
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 15,
        tokensOut: 20,
        latencyMs: 3,
        model: options.model,
      };
    }

    if (sys.includes('ThinkSpace Expander')) {
      return {
        text: JSON.stringify({
          rationale: 'Expanded into 2 testable hypotheses.',
          nodes: [
            {
              type: 'hypothesis',
              title: 'Edge Caching Layer',
              content: 'Reduces origin load by 65%.',
              relationFromSource: 'supports',
              edgeLabel: 'mitigates load',
            },
            {
              type: 'question',
              title: 'Cache Invalidation SLA',
              content: 'How quickly must stale keys expire?',
              relationFromSource: 'refines',
              edgeLabel: 'requires SLA',
            },
          ],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 18,
        tokensOut: 25,
        latencyMs: 3,
        model: options.model,
      };
    }

    if (sys.includes('Orchestration Planner')) {
      return {
        text: JSON.stringify({
          planRationale: 'Run Quant and Architect in parallel, then Synthesizer.',
          tasks: [
            {
              taskKey: 't1',
              title: 'Capacity Calculation',
              instruction: 'Calculate 120 * 4 using calculator_eval.',
              agentName: 'Backend Developer Agent',
              dependsOn: [],
            },
            {
              taskKey: 't2',
              title: 'Topology Blueprint',
              instruction: 'Outline service boundaries.',
              agentName: 'Software Architect Agent',
              dependsOn: [],
            },
            {
              taskKey: 't3',
              title: 'Final Plan Merge',
              instruction: 'Combine calculations and topology.',
              agentName: 'Quality and Monitoring Agent',
              dependsOn: ['t1', 't2'],
            },
          ],
        }),
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 30,
        tokensOut: 40,
        latencyMs: 5,
        model: options.model,
      };
    }

    // Tool call check for Cognitive Engine & Quant agent
    if (
      options.tools?.some((t) => t.name === 'calculator_eval') &&
      lastMsg.role === 'user' &&
      lastMsg.content.includes('120 * 4')
    ) {
      return {
        text: '',
        thoughtSummary: '',
        toolCalls: [
          {
            id: 'call_calc_1',
            name: 'calculator_eval',
            arguments: { expression: '120 * 4' },
          },
        ],
        tokensIn: 15,
        tokensOut: 12,
        latencyMs: 3,
        model: options.model,
      };
    }

    if (lastMsg.role === 'tool') {
      const text = `Tool verified output: ${lastMsg.content}`;
      options.onTextDelta?.(text);
      return {
        text,
        thoughtSummary: '',
        toolCalls: [],
        tokensIn: 20,
        tokensOut: 15,
        latencyMs: 3,
        model: options.model,
      };
    }

    const reply =
      'Completed grounded execution: verified throughput calculation equals 480 requests per second under nominal operating conditions with tool confirmation.';
    options.onTextDelta?.(reply);
    return {
      text: reply,
      thoughtSummary: '',
      toolCalls: [],
      tokensIn: 15,
      tokensOut: 10,
      latencyMs: 3,
      model: options.model,
    };
  }
}

describe('CognitiveEngine, ThinkSpaceAI, and MultiAgentOrchestrator', () => {
  it('prunes cyclic dependencies in sanitizeTaskDag', () => {
    const clean = sanitizeTaskDag([
      { taskKey: 'a', title: 'A', instruction: '', agentName: 'X', dependsOn: ['b', 'a'] },
      { taskKey: 'b', title: 'B', instruction: '', agentName: 'Y', dependsOn: ['a', 'missing'] },
    ]);
    assert.deepEqual(clean[0].dependsOn, ['b']);
    assert.deepEqual(clean[1].dependsOn, []);
  });

  it('executes full multi-stage CognitiveEngine pipeline with real tool call and memory write', async () => {
    const db = openDatabase(':memory:');
    const vault = new SecretVault(crypto.randomBytes(32));
    const store = new VyntheryxStore(db, vault);
    const ws = store.bootstrapDefaults();
    store.createProvider({
      name: 'Test Gemini',
      type: 'gemini',
      apiKey: 'test-key',
      defaultModel: 'gemini-4-hydrogen',
      isDefault: true,
    });

    const config = loadConfig({ dbPath: ':memory:', envProviders: emptyProviders });
    const gateway = new ModelGateway(store, config, {
      gemini: new DeterministicTestAdapter(),
    });
    const embeddings = new EmbeddingService(gateway);
    const tools = new ToolRegistry(store, embeddings);
    const cognitive = new CognitiveEngine(store, gateway, tools, embeddings);

    const events: string[] = [];
    const res = await cognitive.execute(
      {
        workspaceId: ws.id,
        prompt: 'Compute 120 * 4 req/s capacity.',
        depth: 'balanced',
        mode: 'auto',
        enableTools: true,
        enableMemoryRecall: true,
        autoConsolidateMemory: true,
      },
      (ev) => events.push(ev.type),
    );

    assert.equal(res.session.status, 'completed');
    assert.ok(res.steps.some((s) => s.type === 'decompose'));
    assert.ok(res.steps.some((s) => s.type === 'tool_call'));
    assert.ok(
      res.steps.some((s) => s.type === 'tool_result' && s.content.includes('480')),
    );
    assert.ok(res.steps.some((s) => s.type === 'critique'));
    assert.ok(res.steps.some((s) => s.type === 'synthesize'));
    assert.ok(events.includes('completed'));
    assert.equal(store.listMemoryNodes(ws.id).length, 1);

    db.close();
  });

  it('executes ThinkSpaceAI expand & synthesize and MultiAgentOrchestrator DAG', async () => {
    const db = openDatabase(':memory:');
    const vault = new SecretVault(crypto.randomBytes(32));
    const store = new VyntheryxStore(db, vault);
    const ws = store.bootstrapDefaults();
    store.createProvider({
      name: 'Test Gemini',
      type: 'gemini',
      apiKey: 'test-key',
      defaultModel: 'gemini-4-hydrogen',
      isDefault: true,
    });

    const config = loadConfig({ dbPath: ':memory:', envProviders: emptyProviders });
    const gateway = new ModelGateway(store, config, {
      gemini: new DeterministicTestAdapter(),
    });
    const embeddings = new EmbeddingService(gateway);
    const tools = new ToolRegistry(store, embeddings);
    const tsAi = new ThinkSpaceAI(store, gateway);
    const orchestrator = new MultiAgentOrchestrator(store, gateway, tools);

    const ts = store.listThinkSpaces(ws.id)[0];
    const initialGraph = store.getThinkSpaceGraph(ts.id)!;
    const expandRes = await tsAi.runAction({
      thinkspaceId: ts.id,
      action: 'expand',
      nodeIds: [initialGraph.nodes[0].id],
    });
    assert.equal(expandRes.createdNodes.length, 2);
    assert.equal(expandRes.createdEdges.length, 2);

    const run = await orchestrator.executeRunSync({
      workspaceId: ws.id,
      goal: 'Compute 120 * 4 capacity and design topology',
      strategy: 'adaptive_dag',
      thinkspaceId: ts.id,
    });

    assert.equal(run.status, 'completed');
    assert.equal(run.tasks.length, 3);
    assert.ok(run.tasks.every((t) => t.status === 'completed'));
    const quantTask = run.tasks.find((t) => t.taskKey === 't1')!;
    assert.equal(quantTask.toolTrace.length, 1);
    assert.equal(
      (quantTask.toolTrace[0].result as { value: number }).value,
      480,
    );
    assert.ok(run.finalSynthesis.length > 0);

    // Verify synthesis pushed an agent_output node to ThinkSpace
    const updatedGraph = store.getThinkSpaceGraph(ts.id)!;
    assert.ok(updatedGraph.nodes.some((n) => n.type === 'agent_output'));

    db.close();
  });
});
