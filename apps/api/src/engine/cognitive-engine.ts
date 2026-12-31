import crypto from 'node:crypto';
import type {
  CognitiveMode,
  CognitiveRunRequest,
  CognitiveSessionDTO,
  CognitiveStepDTO,
  CognitiveStepType,
} from '@vyntheryx/shared';
import {
  computeLocalVector,
  cosineSimilarity,
  type EmbeddingService,
} from '../ai/embeddings.js';
import type { ModelGateway } from '../ai/gateway.js';
import type { ChatMessage } from '../ai/types.js';
import type { VyntheryxStore } from '../db/repositories.js';
import type { ToolRegistry } from '../tools/registry.js';
import {
  fenceUntrustedContent,
  UNTRUSTED_CONTENT_RULE,
} from '../security/prompt-fencing.js';

export type CognitiveStreamEvent =
  | { type: 'session'; session: CognitiveSessionDTO }
  | { type: 'step.created'; step: CognitiveStepDTO }
  | {
      type: 'step.delta';
      runId: string;
      phase: CognitiveStepType;
      delta: string;
    }
  | {
      type: 'completed';
      sessionId: string;
      runId: string;
      recommendedMode: CognitiveMode;
      finalOutput: string;
    }
  | { type: 'error'; message: string; code?: string };

interface IntentAnalysis {
  recommendedMode: Exclude<CognitiveMode, 'auto'>;
  complexity: 'simple' | 'technical' | 'complex' | 'research' | 'ambiguous';
  riskLevel: 'low' | 'medium' | 'high';
  needsClarification: boolean;
  clarificationQuestion: string;
  constraints: string[];
  missingInformation: string[];
}

interface DecompositionPlan {
  objectiveSummary: string;
  subGoals: string[];
  approachesCompared: Array<{
    approach: string;
    pros: string;
    cons: string;
    feasibility: string;
  }>;
  potentialFailures: string[];
  recommendedTools: string[];
  needsCritique: boolean;
}

interface ConsolidationResult {
  shouldStore: boolean;
  title: string;
  kind: 'fact' | 'insight' | 'decision' | 'procedure' | 'reference';
  content: string;
  tags: string[];
}

const MODE_SYSTEM_DIRECTIVES: Record<Exclude<CognitiveMode, 'auto'>, string> = {
  quick_answer:
    'Mode: Quick Answer. Deliver a direct, crisp, verified answer without fluff.',
  deep_analysis:
    'Mode: Deep Analysis. Examine root causes, assumptions, constraints, edge cases, and trade-offs systematically.',
  brainstorming:
    'Mode: Brainstorming. Explore multiple divergent architectural and product directions with pros/cons and bold possibilities.',
  research:
    'Mode: Research. Gather grounded evidence, compare approaches objectively, and explicitly flag unknowns.',
  engineering:
    'Mode: Engineering. Design production-grade system architecture, data flows, error recovery, and verification strategy.',
  coding:
    'Mode: Coding. Write clean, modular, type-safe code with explicit boundary checks and verification notes.',
  debugging:
    'Mode: Debugging. Trace root causes strictly from evidence, isolate failure states, and propose minimal verified fixes.',
  strategic_planning:
    'Mode: Strategic Planning. Produce phased milestones, resource trade-offs, risk mitigations, and measurable acceptance criteria.',
  autonomous_execution:
    'Mode: Autonomous Execution. Break down into executable tool-verified steps, verify outputs, and summarize concrete evidence.',
};

export class CognitiveEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
    private readonly tools: ToolRegistry,
    private readonly embeddings: EmbeddingService,
  ) {}

  async execute(
    req: CognitiveRunRequest,
    emit: (ev: CognitiveStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<{
    session: CognitiveSessionDTO;
    steps: CognitiveStepDTO[];
    recommendedMode: CognitiveMode;
    finalOutput: string;
  }> {
    const provider = this.gateway.resolveProvider(req.providerId);
    const model = req.model || provider.defaultModel;
    const settings = this.store.getWorkspaceSettings(req.workspaceId);
    const runId = `crun_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

    let session = req.sessionId
      ? this.store.getCognitiveSession(req.sessionId)
      : null;

    const requestedMode: CognitiveMode = req.mode ?? 'auto';
    if (!session) {
      const title =
        req.prompt.trim().slice(0, 68) + (req.prompt.length > 68 ? '…' : '');
      session = this.store.createCognitiveSession({
        workspaceId: req.workspaceId,
        title,
        mode: requestedMode,
        providerId: provider.id,
        model,
      });
    }

    this.store.updateCognitiveSessionStatus(
      session.id,
      'running',
      provider.id,
      model,
      requestedMode,
    );
    session = this.store.getCognitiveSession(session.id)!;
    emit({ type: 'session', session });

    const producedSteps: CognitiveStepDTO[] = [];
    let stepIndex = 0;

    const recordStep = (params: {
      type: CognitiveStepType;
      title: string;
      content: string;
      metadata?: Record<string, unknown>;
      latencyMs?: number;
      tokensIn?: number;
      tokensOut?: number;
    }) => {
      const step = this.store.appendCognitiveStep({
        sessionId: session!.id,
        runId,
        stepIndex: stepIndex++,
        ...params,
      });
      producedSteps.push(step);
      emit({ type: 'step.created', step });
      return step;
    };

    this.store.appendExecutionEvent({
      workspaceId: req.workspaceId,
      sourceType: 'cognitive',
      sourceId: session.id,
      eventType: 'cognitive.run.started',
      payload: { runId, depth: req.depth, mode: requestedMode, model },
    });

    try {
      const priorSteps = this.store.listCognitiveSteps(session.id);
      const priorContextLines: string[] = [];
      for (const s of priorSteps) {
        if (s.type === 'synthesize' || s.type === 'reasoning') {
          priorContextLines.push(
            `[Prior ${s.title}]: ${s.content.slice(0, 1200)}`,
          );
        }
      }

      // ── Phase 1: Memory Recall ─────────────────────────────────────────────
      let recalledContext = '';
      if (req.enableMemoryRecall) {
        const recallStart = Date.now();
        const memories = this.store.listMemoryNodes(req.workspaceId);
        if (memories.length > 0) {
          const qEmb = (await this.embeddings.embed(req.prompt)).vector;
          const qLocal = computeLocalVector(req.prompt);
          const ranked = memories
            .map((m) => {
              const sim =
                m.embedding && m.embedding.length === qEmb.length
                  ? cosineSimilarity(qEmb, m.embedding)
                  : cosineSimilarity(
                      qLocal,
                      computeLocalVector(`${m.title} ${m.content}`),
                    );
              return { memory: m, similarity: sim };
            })
            .filter((item) => item.similarity > 0.12)
            .sort((a, b) => b.similarity - a.similarity)
            .slice(0, 4);

          if (ranked.length > 0) {
            recalledContext = ranked
              .map(
                (r) =>
                  `- [${r.memory.kind.toUpperCase()} | sim=${r.similarity.toFixed(2)}] ${r.memory.title}: ${r.memory.content}`,
              )
              .join('\n');
            recordStep({
              type: 'memory_recall',
              title: `Recalled ${ranked.length} Workspace Memory Node(s)`,
              content: recalledContext,
              metadata: {
                memoryIds: ranked.map((r) => r.memory.id),
              },
              latencyMs: Date.now() - recallStart,
            });
          }
        }
      }

      // ── Phase 2: Intent, Mode Recommendation, Constraint & Risk Analysis ──
      let activeMode: Exclude<CognitiveMode, 'auto'> =
        requestedMode === 'auto' ? 'deep_analysis' : requestedMode;

      if (req.depth !== 'fast' || requestedMode === 'auto') {
        try {
          const intentRes = await this.gateway.generateJson<IntentAnalysis>({
            providerId: provider.id,
            model,
            temperature: 0.15,
            signal,
            systemInstruction:
              'You are the VYNTHERYX Intent & Constraint Analyzer. Classify the user request into the best response mode, extract explicit constraints, identify missing critical info, and assess operational risk. Output JSON.',
            messages: [
              {
                role: 'user',
                content: `Request:\n${req.prompt}\n\nWorkspace Preferred Stack: ${settings.preferredStack}`,
              },
            ],
            jsonSchema: {
              type: 'object',
              properties: {
                recommendedMode: {
                  type: 'string',
                  enum: [
                    'quick_answer',
                    'deep_analysis',
                    'brainstorming',
                    'research',
                    'engineering',
                    'coding',
                    'debugging',
                    'strategic_planning',
                    'autonomous_execution',
                  ],
                },
                complexity: {
                  type: 'string',
                  enum: [
                    'simple',
                    'technical',
                    'complex',
                    'research',
                    'ambiguous',
                  ],
                },
                riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
                needsClarification: { type: 'boolean' },
                clarificationQuestion: { type: 'string' },
                constraints: { type: 'array', items: { type: 'string' } },
                missingInformation: { type: 'array', items: { type: 'string' } },
              },
              required: [
                'recommendedMode',
                'complexity',
                'riskLevel',
                'needsClarification',
                'clarificationQuestion',
                'constraints',
                'missingInformation',
              ],
            },
          });

          if (requestedMode === 'auto') {
            activeMode = intentRes.data.recommendedMode;
          }

          recordStep({
            type: 'intent_classification',
            title: `Intent & Mode: ${activeMode.replace('_', ' ')} (${intentRes.data.complexity}, risk=${intentRes.data.riskLevel})`,
            content: [
              `**Active Mode:** \`${activeMode}\` ${requestedMode === 'auto' ? '(Auto-Recommended)' : '(User Selected)'}`,
              `**Complexity:** ${intentRes.data.complexity} · **Risk:** ${intentRes.data.riskLevel}`,
              intentRes.data.constraints.length > 0
                ? `\n**Extracted Constraints:**\n${intentRes.data.constraints.map((c) => `- ${c}`).join('\n')}`
                : '',
              intentRes.data.missingInformation.length > 0
                ? `\n**Uncertainties / Gaps:**\n${intentRes.data.missingInformation.map((m) => `- ${m}`).join('\n')}`
                : '',
            ]
              .filter(Boolean)
              .join('\n'),
            metadata: { intent: intentRes.data, activeMode },
            latencyMs: intentRes.raw.latencyMs,
            tokensIn: intentRes.raw.tokensIn,
            tokensOut: intentRes.raw.tokensOut,
          });

          if (
            intentRes.data.needsClarification &&
            intentRes.data.complexity === 'ambiguous' &&
            intentRes.data.clarificationQuestion
          ) {
            recordStep({
              type: 'clarification',
              title: 'Clarification Recommended',
              content: intentRes.data.clarificationQuestion,
              metadata: { ambiguityDetected: true },
            });
          }
        } catch {
          // Proceed safely if intent analyzer fails on smaller local models
        }
      }

      // ── Phase 3: Multi-Approach Decomposition (balanced / deep) ───────────
      let decomposition: DecompositionPlan | null = null;
      if (req.depth !== 'fast' && activeMode !== 'quick_answer') {
        const decRes = await this.gateway.generateJson<DecompositionPlan>({
          providerId: provider.id,
          model,
          temperature: 0.2,
          signal,
          systemInstruction:
            'You are the VYNTHERYX Cognitive Decomposition Planner. Break the objective into verifiable sub-goals, compare candidate approaches with feasibility notes, and identify potential failure modes. Output JSON.',
          messages: [
            {
              role: 'user',
              content: [
                `Objective:\n${req.prompt}`,
                `Mode: ${activeMode}`,
                recalledContext ? `\nRecalled Memory:\n${recalledContext}` : '',
              ].join('\n'),
            },
          ],
          jsonSchema: {
            type: 'object',
            properties: {
              objectiveSummary: { type: 'string' },
              subGoals: { type: 'array', items: { type: 'string' } },
              approachesCompared: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    approach: { type: 'string' },
                    pros: { type: 'string' },
                    cons: { type: 'string' },
                    feasibility: { type: 'string' },
                  },
                  required: ['approach', 'pros', 'cons', 'feasibility'],
                },
              },
              potentialFailures: { type: 'array', items: { type: 'string' } },
              recommendedTools: { type: 'array', items: { type: 'string' } },
              needsCritique: { type: 'boolean' },
            },
            required: [
              'objectiveSummary',
              'subGoals',
              'approachesCompared',
              'potentialFailures',
              'recommendedTools',
              'needsCritique',
            ],
          },
        });
        decomposition = decRes.data;
        recordStep({
          type: 'decompose',
          title: 'Structured Goal & Alternative Comparison',
          content: [
            `**Summary:** ${decomposition.objectiveSummary}`,
            '',
            '**Execution Plan:**',
            ...decomposition.subGoals.map((g, i) => `${i + 1}. ${g}`),
            decomposition.approachesCompared?.length > 0
              ? `\n**Approaches Evaluated:**\n${decomposition.approachesCompared
                  .map(
                    (a) =>
                      `- **${a.approach}** (${a.feasibility}) — Pros: ${a.pros} | Cons: ${a.cons}`,
                  )
                  .join('\n')}`
              : '',
            decomposition.potentialFailures?.length > 0
              ? `\n**Potential Failure Risks:**\n${decomposition.potentialFailures.map((f) => `- ${f}`).join('\n')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          metadata: { plan: decomposition },
          latencyMs: decRes.raw.latencyMs,
          tokensIn: decRes.raw.tokensIn,
          tokensOut: decRes.raw.tokensOut,
        });
      }

      // ── Phase 4: Tool-Augmented Reasoning Loop ─────────────────────────────
      const availableTools = req.enableTools ? this.tools.getSchemas() : [];
      const systemPrompt = [
        'You are the VYNTHERYX Cognitive Engine, the central intelligence core of an autonomous engineering organization.',
        MODE_SYSTEM_DIRECTIVES[activeMode],
        `Preferred engineering stack context: ${settings.preferredStack}.`,
        'Distinguish verified facts from assumptions. Use tools whenever deterministic calculation, JSON analytics, web retrieval, or memory lookup increases accuracy. Never fabricate tool results, external API responses, or file checks.',
        UNTRUSTED_CONTENT_RULE,
      ].join(' ');

      const userPromptParts = [
        `User Request:\n${req.prompt}`,
        priorContextLines.length > 0
          ? `\nSession Context:\n${priorContextLines.slice(-4).join('\n')}`
          : '',
        recalledContext ? `\nWorkspace Memory:\n${recalledContext}` : '',
        decomposition
          ? `\nDecomposition Plan:\n${decomposition.subGoals.map((g, i) => `${i + 1}. ${g}`).join('\n')}`
          : '',
      ].filter(Boolean);

      const messages: ChatMessage[] = [
        { role: 'user', content: userPromptParts.join('\n') },
      ];

      let draftAnswer = '';
      const maxToolRounds = 5;

      for (let round = 0; round < maxToolRounds; round++) {
        const res = await this.gateway.generate({
          providerId: provider.id,
          model,
          systemInstruction: systemPrompt,
          messages,
          tools: availableTools,
          temperature: activeMode === 'brainstorming' ? 0.6 : 0.3,
          signal,
          onTextDelta:
            req.depth === 'fast' || activeMode === 'quick_answer'
              ? (delta) =>
                  emit({
                    type: 'step.delta',
                    runId,
                    phase: 'synthesize',
                    delta,
                  })
              : (delta) =>
                  emit({
                    type: 'step.delta',
                    runId,
                    phase: 'reasoning',
                    delta,
                  }),
        });

        if (res.thoughtSummary) {
          recordStep({
            type: 'reasoning',
            title: 'Reasoning Summary',
            content: res.thoughtSummary,
            latencyMs: res.latencyMs,
          });
        }

        if (res.toolCalls.length > 0) {
          messages.push({
            role: 'assistant',
            content: res.text,
            toolCalls: res.toolCalls,
          });

          for (const tc of res.toolCalls) {
            recordStep({
              type: 'tool_call',
              title: `Invoke Tool: ${tc.name}`,
              content: JSON.stringify(tc.arguments, null, 2),
              metadata: { tool: tc.name, callId: tc.id, args: tc.arguments },
            });

            const execRes = await this.tools.execute(tc.name, tc.arguments, {
              workspaceId: req.workspaceId,
              thinkspaceId: req.thinkspaceId,
              sourceLabel: `cognitive:${session.id}`,
            });

            const serialized = JSON.stringify(execRes.data, null, 2);
            recordStep({
              type: 'tool_result',
              title: `Tool Result: ${tc.name} (${execRes.ok ? 'OK' : 'Error'})`,
              content: serialized,
              metadata: {
                tool: tc.name,
                callId: tc.id,
                ok: execRes.ok,
              },
              latencyMs: execRes.durationMs,
            });

            messages.push({
              role: 'tool',
              callId: tc.id,
              name: tc.name,
              // Tool output (incl. web_fetch pages) is untrusted data.
              content: fenceUntrustedContent(`tool:${tc.name}`, serialized),
            });
          }
          continue;
        }

        draftAnswer = res.text;
        if (req.depth !== 'fast' && activeMode !== 'quick_answer') {
          recordStep({
            type: 'reasoning',
            title: 'Draft Analytical Response',
            content: draftAnswer,
            latencyMs: res.latencyMs,
            tokensIn: res.tokensIn,
            tokensOut: res.tokensOut,
          });
        }
        break;
      }

      if (!draftAnswer) {
        const finalPass = await this.gateway.generate({
          providerId: provider.id,
          model,
          systemInstruction: systemPrompt,
          messages,
          temperature: 0.3,
          signal,
        });
        draftAnswer = finalPass.text;
      }

      // ── Phase 5: Adversarial Verification & Synthesis ──────────────────────
      let finalOutput = draftAnswer;
      const shouldCritique =
        activeMode !== 'quick_answer' &&
        (req.depth === 'deep' ||
          (req.depth === 'balanced' && (decomposition?.needsCritique ?? true)));

      if (shouldCritique) {
        const critiqueRes = await this.gateway.generate({
          providerId: provider.id,
          model,
          temperature: 0.2,
          signal,
          systemInstruction:
            'You are the VYNTHERYX Adversarial Verification Layer. Audit the draft response against the user request. Separate facts from assumptions, detect any contradictions, flag unverified claims, and list concrete improvements.',
          messages: [
            {
              role: 'user',
              content: `Original Request:\n${req.prompt}\n\nDraft Response:\n${draftAnswer}`,
            },
          ],
          onTextDelta: (delta) =>
            emit({ type: 'step.delta', runId, phase: 'critique', delta }),
        });

        recordStep({
          type: 'critique',
          title: 'Reliability & Verification Audit',
          content: critiqueRes.text,
          latencyMs: critiqueRes.latencyMs,
          tokensIn: critiqueRes.tokensIn,
          tokensOut: critiqueRes.tokensOut,
        });

        const synthRes = await this.gateway.generate({
          providerId: provider.id,
          model,
          temperature: 0.25,
          signal,
          systemInstruction:
            'You are the VYNTHERYX Synthesis Core. Produce the final authoritative answer incorporating valid verification fixes while clearly distinguishing confirmed facts from recommendations.',
          messages: [
            {
              role: 'user',
              content: `Original Request:\n${req.prompt}\n\nDraft Response:\n${draftAnswer}\n\nVerification Audit:\n${critiqueRes.text}\n\nProduce the refined final response:`,
            },
          ],
          onTextDelta: (delta) =>
            emit({ type: 'step.delta', runId, phase: 'synthesize', delta }),
        });

        finalOutput = synthRes.text;
        recordStep({
          type: 'synthesize',
          title: 'Verified Final Synthesis',
          content: finalOutput,
          latencyMs: synthRes.latencyMs,
          tokensIn: synthRes.tokensIn,
          tokensOut: synthRes.tokensOut,
        });
      } else {
        recordStep({
          type: 'synthesize',
          title: 'Final Output',
          content: finalOutput,
        });
      }

      // ── Phase 6: Memory Consolidation ──────────────────────────────────────
      if (req.autoConsolidateMemory && finalOutput.length > 80) {
        try {
          const memRes = await this.gateway.generateJson<ConsolidationResult>({
            providerId: provider.id,
            model,
            temperature: 0.1,
            signal,
            systemInstruction:
              'Decide if this interaction produced a durable, reusable insight, architectural decision, or verified fact worth storing in long-term workspace memory. Output JSON.',
            messages: [
              {
                role: 'user',
                content: `Prompt: ${req.prompt.slice(0, 1000)}\n\nAnswer: ${finalOutput.slice(0, 2500)}`,
              },
            ],
            jsonSchema: {
              type: 'object',
              properties: {
                shouldStore: { type: 'boolean' },
                title: { type: 'string' },
                kind: {
                  type: 'string',
                  enum: ['fact', 'insight', 'decision', 'procedure', 'reference'],
                },
                content: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
              },
              required: ['shouldStore', 'title', 'kind', 'content', 'tags'],
            },
          });

          if (
            memRes.data.shouldStore &&
            memRes.data.title &&
            memRes.data.content
          ) {
            const emb = await this.embeddings.embed(
              `${memRes.data.title}\n${memRes.data.content}`,
            );
            const saved = this.store.createMemoryNode({
              workspaceId: req.workspaceId,
              kind: memRes.data.kind,
              title: memRes.data.title.slice(0, 160),
              content: memRes.data.content.slice(0, 4000),
              tags: memRes.data.tags.slice(0, 6),
              importance: 0.72,
              source: `cognitive:${session.id}`,
              embedding: emb.vector,
              embeddingModel: emb.model,
            });
            recordStep({
              type: 'memory_write',
              title: `Consolidated Memory: ${saved.title}`,
              content: saved.content,
              metadata: { memoryId: saved.id, tags: saved.tags },
              latencyMs: memRes.raw.latencyMs,
            });
          }
        } catch {
          // Non-fatal
        }
      }

      this.store.updateCognitiveSessionStatus(
        session.id,
        'completed',
        provider.id,
        model,
        activeMode,
      );
      this.store.appendExecutionEvent({
        workspaceId: req.workspaceId,
        sourceType: 'cognitive',
        sourceId: session.id,
        eventType: 'cognitive.run.completed',
        payload: { runId, mode: activeMode, steps: producedSteps.length },
      });

      emit({
        type: 'completed',
        sessionId: session.id,
        runId,
        recommendedMode: activeMode,
        finalOutput,
      });

      return {
        session: this.store.getCognitiveSession(session.id)!,
        steps: producedSteps,
        recommendedMode: activeMode,
        finalOutput,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateCognitiveSessionStatus(session.id, 'failed');
      recordStep({
        type: 'error',
        title: 'Cognitive Execution Error',
        content: msg,
      });
      this.store.appendExecutionEvent({
        workspaceId: req.workspaceId,
        sourceType: 'cognitive',
        sourceId: session.id,
        eventType: 'cognitive.run.failed',
        payload: { runId, error: msg },
      });
      throw err;
    }
  }
}
