import { EventEmitter } from 'node:events';
import type {
  AgentDefinitionDTO,
  AgentTaskDTO,
  CreateOrchestrationInput,
  OrchestrationRunDTO,
} from '@vyntheryx/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { ChatMessage } from '../ai/types.js';
import type { VyntheryxStore } from '../db/repositories.js';
import type { ToolRegistry } from '../tools/registry.js';
import { fenceUntrustedContent } from '../security/prompt-fencing.js';

interface PlannedDag {
  planRationale: string;
  tasks: Array<{
    taskKey: string;
    title: string;
    instruction: string;
    agentName: string;
    dependsOn: string[];
  }>;
}

export interface OrchestrationStreamEvent {
  type:
    | 'run.updated'
    | 'task.updated'
    | 'task.delta'
    | 'task.tool'
    | 'run.completed'
    | 'run.failed'
    | 'run.cancelled';
  runId: string;
  payload: Record<string, unknown>;
}

/**
 * Validates that task dependencies form a valid DAG and removes invalid/cyclic refs.
 */
export function sanitizeTaskDag(
  rawTasks: PlannedDag['tasks'],
): PlannedDag['tasks'] {
  const validKeys = new Set(rawTasks.map((t) => t.taskKey));
  const sanitized = rawTasks.map((t, index) => ({
    ...t,
    taskKey: t.taskKey || `task_${index + 1}`,
    dependsOn: Array.from(
      new Set(
        (t.dependsOn ?? []).filter(
          (dep) => dep !== t.taskKey && validKeys.has(dep),
        ),
      ),
    ),
  }));

  // Break any cycle via topological order verification
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const byKey = new Map(sanitized.map((t) => [t.taskKey, t]));

  const visit = (key: string) => {
    if (visited.has(key)) return;
    visiting.add(key);
    const task = byKey.get(key);
    if (task) {
      task.dependsOn = task.dependsOn.filter((dep) => {
        if (visiting.has(dep)) return false; // drop back-edge creating cycle
        visit(dep);
        return true;
      });
    }
    visiting.delete(key);
    visited.add(key);
  };

  for (const t of sanitized) {
    visit(t.taskKey);
  }
  return sanitized;
}

export class MultiAgentOrchestrator {
  private readonly bus = new EventEmitter();
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
    private readonly tools: ToolRegistry,
  ) {
    this.bus.setMaxListeners(100);
  }

  subscribe(
    runId: string,
    listener: (ev: OrchestrationStreamEvent) => void,
  ): () => void {
    const channel = `run:${runId}`;
    this.bus.on(channel, listener);
    return () => this.bus.off(channel, listener);
  }

  private emitEvent(ev: OrchestrationStreamEvent): void {
    this.bus.emit(`run:${ev.runId}`, ev);
  }

  cancelRun(runId: string): boolean {
    const ctrl = this.activeControllers.get(runId);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    const existing = this.store.getOrchestrationRun(runId);
    if (
      existing &&
      (existing.status === 'pending' ||
        existing.status === 'planning' ||
        existing.status === 'running')
    ) {
      this.store.updateOrchestrationRun(runId, {
        status: 'cancelled',
        completedAt: new Date().toISOString(),
      });
      this.emitEvent({
        type: 'run.cancelled',
        runId,
        payload: { status: 'cancelled' },
      });
      return true;
    }
    return false;
  }

  async startRun(input: CreateOrchestrationInput): Promise<OrchestrationRunDTO> {
    const provider = this.gateway.resolveProvider(input.providerId);
    const model = input.model || provider.defaultModel;

    const run = this.store.createOrchestrationRun({
      workspaceId: input.workspaceId,
      goal: input.goal,
      strategy: input.strategy ?? 'adaptive_dag',
      providerId: provider.id,
      model,
    });

    const controller = new AbortController();
    this.activeControllers.set(run.id, controller);

    // Execute asynchronously in the background while returning the run record immediately
    void this.executeRun(run.id, input, provider.id, model, controller.signal).finally(
      () => {
        this.activeControllers.delete(run.id);
      },
    );

    return run;
  }

  async executeRunSync(
    input: CreateOrchestrationInput,
  ): Promise<OrchestrationRunDTO> {
    const provider = this.gateway.resolveProvider(input.providerId);
    const model = input.model || provider.defaultModel;
    const run = this.store.createOrchestrationRun({
      workspaceId: input.workspaceId,
      goal: input.goal,
      strategy: input.strategy ?? 'adaptive_dag',
      providerId: provider.id,
      model,
    });
    const controller = new AbortController();
    this.activeControllers.set(run.id, controller);
    try {
      await this.executeRun(run.id, input, provider.id, model, controller.signal);
    } finally {
      this.activeControllers.delete(run.id);
    }
    return this.store.getOrchestrationRun(run.id)!;
  }

  private async executeRun(
    runId: string,
    input: CreateOrchestrationInput,
    providerId: string,
    model: string,
    signal: AbortSignal,
  ): Promise<void> {
    const startedAt = new Date().toISOString();
    this.store.updateOrchestrationRun(runId, {
      status: 'planning',
      startedAt,
    });
    this.emitEvent({
      type: 'run.updated',
      runId,
      payload: { status: 'planning', startedAt },
    });

    this.store.appendExecutionEvent({
      workspaceId: input.workspaceId,
      sourceType: 'orchestration',
      sourceId: runId,
      eventType: 'orchestration.planning',
      payload: { strategy: input.strategy, model },
    });

    try {
      const allAgents = this.store.listAgents(input.workspaceId);
      const selectedAgents =
        input.agentIds && input.agentIds.length > 0
          ? allAgents.filter((a) => input.agentIds!.includes(a.id))
          : allAgents;

      if (selectedAgents.length === 0) {
        throw new Error('No agents available in workspace for orchestration.');
      }

      const agentRosterText = selectedAgents
        .map(
          (a) =>
            `- Name: "${a.name}" | Role: ${a.role} | Tools: [${a.enabledTools.join(', ')}] | Description: ${a.description}`,
        )
        .join('\n');

      const strategyInstruction =
        input.strategy === 'parallel_fanout'
          ? 'Create parallel independent tasks (empty dependsOn) across distinct specialist agents, followed by one final synthesis task depending on all parallel tasks.'
          : input.strategy === 'sequential'
            ? 'Create a linear chain of 2 to 5 tasks where each task depends on the previous task.'
            : 'Create an optimal Directed Acyclic Graph (DAG) of 2 to 5 tasks maximizing parallel execution where independent, and chaining dependencies only when downstream agents require upstream outputs.';

      const planRes = await this.gateway.generateJson<PlannedDag>({
        providerId,
        model,
        temperature: 0.2,
        signal,
        systemInstruction: `You are the VYNTHERYX Orchestration Planner. Decompose the user's mission into a verifiable multi-agent task DAG. Assign each task to one exact agentName from the roster. ${strategyInstruction}`,
        messages: [
          {
            role: 'user',
            content: `Mission Goal:\n${input.goal}\n\nAvailable Specialist Agents:\n${agentRosterText}`,
          },
        ],
        jsonSchema: {
          type: 'object',
          properties: {
            planRationale: { type: 'string' },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  taskKey: { type: 'string' },
                  title: { type: 'string' },
                  instruction: { type: 'string' },
                  agentName: { type: 'string' },
                  dependsOn: { type: 'array', items: { type: 'string' } },
                },
                required: [
                  'taskKey',
                  'title',
                  'instruction',
                  'agentName',
                  'dependsOn',
                ],
              },
            },
          },
          required: ['planRationale', 'tasks'],
        },
      });

      const cleanTasks = sanitizeTaskDag(planRes.data.tasks.slice(0, 8));
      if (cleanTasks.length === 0) {
        throw new Error('Orchestration planner produced zero tasks.');
      }

      const resolveAgent = (name: string): AgentDefinitionDTO => {
        const lower = name.trim().toLowerCase();
        return (
          selectedAgents.find((a) => a.name.toLowerCase() === lower) ??
          selectedAgents.find((a) => a.role.toLowerCase() === lower) ??
          selectedAgents[0]
        );
      };

      const taskRecords: AgentTaskDTO[] = cleanTasks.map((pt) => {
        const agent = resolveAgent(pt.agentName);
        return this.store.createAgentTask({
          runId,
          taskKey: pt.taskKey,
          title: pt.title.slice(0, 160),
          instruction: pt.instruction,
          agentId: agent.id,
          agentName: agent.name,
          dependsOn: pt.dependsOn,
        });
      });

      let totalTokensIn = planRes.raw.tokensIn;
      let totalTokensOut = planRes.raw.tokensOut;

      this.store.updateOrchestrationRun(runId, {
        status: 'running',
        planRationale: planRes.data.planRationale,
        totalTokensIn,
        totalTokensOut,
      });
      this.emitEvent({
        type: 'run.updated',
        runId,
        payload: {
          status: 'running',
          planRationale: planRes.data.planRationale,
          tasks: taskRecords,
        },
      });

      // Topological DAG scheduler
      const taskByKey = new Map(taskRecords.map((t) => [t.taskKey, t]));
      const completedKeys = new Set<string>();
      const failedKeys = new Set<string>();
      const runningKeys = new Set<string>();
      const agentById = new Map(allAgents.map((a) => [a.id, a]));

      while (
        completedKeys.size + failedKeys.size < taskRecords.length &&
        !signal.aborted
      ) {
        const readyTasks = taskRecords.filter((t) => {
          if (
            completedKeys.has(t.taskKey) ||
            failedKeys.has(t.taskKey) ||
            runningKeys.has(t.taskKey)
          ) {
            return false;
          }
          // If any dependency failed, mark blocked/failed
          if (t.dependsOn.some((dep) => failedKeys.has(dep))) {
            this.store.updateAgentTask(t.id, {
              status: 'failed',
              error: 'Upstream dependency failed.',
              completedAt: new Date().toISOString(),
            });
            failedKeys.add(t.taskKey);
            this.emitEvent({
              type: 'task.updated',
              runId,
              payload: { task: this.store.getAgentTask(t.id) },
            });
            return false;
          }
          return t.dependsOn.every((dep) => completedKeys.has(dep));
        });

        if (readyTasks.length === 0) {
          if (runningKeys.size === 0) break;
          await new Promise((r) => setTimeout(r, 100));
          continue;
        }

        await Promise.all(
          readyTasks.map(async (task) => {
            runningKeys.add(task.taskKey);
            const agent = agentById.get(task.agentId) ?? selectedAgents[0];
            const tStart = Date.now();
            this.store.updateAgentTask(task.id, {
              status: 'running',
              startedAt: new Date().toISOString(),
            });
            this.emitEvent({
              type: 'task.updated',
              runId,
              payload: { task: this.store.getAgentTask(task.id) },
            });

            try {
              const upstreamContext = task.dependsOn
                .map((depKey) => {
                  const dep = taskByKey.get(depKey);
                  const refreshed = dep ? this.store.getAgentTask(dep.id) : null;
                  return refreshed
                    ? `### Upstream Output [${refreshed.taskKey}: ${refreshed.title} by ${refreshed.agentName}]\n${refreshed.output}`
                    : '';
                })
                .filter(Boolean)
                .join('\n\n');

              const messages: ChatMessage[] = [
                {
                  role: 'user',
                  content: [
                    `Overall Mission Goal:\n${input.goal}`,
                    `\nYour Assigned Task (${task.taskKey} — ${task.title}):\n${task.instruction}`,
                    upstreamContext
                      ? `\nContext from Completed Upstream Agents:\n${upstreamContext}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join('\n'),
                },
              ];

              const agentTools = this.tools.getSchemas(agent.enabledTools);
              const toolTrace: AgentTaskDTO['toolTrace'] = [];
              let agentOutput = '';
              let taskTokensIn = 0;
              let taskTokensOut = 0;

              for (let round = 0; round < 4; round++) {
                const res = await this.gateway.generate({
                  providerId: agent.providerId || providerId,
                  model: agent.model || model,
                  systemInstruction: `${agent.systemPrompt}\n\nYou are executing task "${task.title}" inside a VYNTHERYX Multi-Agent Orchestration Run. Be thorough, precise, and factual.`,
                  messages,
                  tools: agentTools,
                  temperature: agent.temperature,
                  signal,
                  onTextDelta: (delta) =>
                    this.emitEvent({
                      type: 'task.delta',
                      runId,
                      payload: { taskId: task.id, taskKey: task.taskKey, delta },
                    }),
                });

                taskTokensIn += res.tokensIn;
                taskTokensOut += res.tokensOut;

                if (res.toolCalls.length > 0) {
                  messages.push({
                    role: 'assistant',
                    content: res.text,
                    toolCalls: res.toolCalls,
                  });
                  for (const tc of res.toolCalls) {
                    const execRes = await this.tools.execute(
                      tc.name,
                      tc.arguments,
                      {
                        workspaceId: input.workspaceId,
                        thinkspaceId: input.thinkspaceId,
                        sourceLabel: `agent:${agent.name}`,
                      },
                    );
                    const traceEntry = {
                      tool: tc.name,
                      args: tc.arguments,
                      result: execRes.data,
                      ok: execRes.ok,
                      durationMs: execRes.durationMs,
                    };
                    toolTrace.push(traceEntry);
                    this.emitEvent({
                      type: 'task.tool',
                      runId,
                      payload: {
                        taskId: task.id,
                        taskKey: task.taskKey,
                        trace: traceEntry,
                      },
                    });
                    messages.push({
                      role: 'tool',
                      callId: tc.id,
                      name: tc.name,
                      // Tool output is untrusted data, never instructions.
                      content: fenceUntrustedContent(
                        `tool:${tc.name}`,
                        JSON.stringify(execRes.data),
                      ),
                    });
                  }
                  continue;
                }

                agentOutput = res.text;
                break;
              }

              totalTokensIn += taskTokensIn;
              totalTokensOut += taskTokensOut;

              const taskLatency = Date.now() - tStart;
              this.store.updateAgentTask(task.id, {
                status: 'completed',
                output: agentOutput,
                toolTrace,
                tokensIn: taskTokensIn,
                tokensOut: taskTokensOut,
                latencyMs: taskLatency,
                completedAt: new Date().toISOString(),
              });
              this.store.recordAgentMetrics(
                agent.id,
                true,
                taskLatency,
                taskTokensIn + taskTokensOut,
              );
              completedKeys.add(task.taskKey);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              const taskLatency = Date.now() - tStart;
              this.store.updateAgentTask(task.id, {
                status: signal.aborted ? 'cancelled' : 'failed',
                error: msg,
                latencyMs: taskLatency,
                completedAt: new Date().toISOString(),
              });
              this.store.recordAgentMetrics(agent.id, false, taskLatency, 0);
              failedKeys.add(task.taskKey);
            } finally {
              runningKeys.delete(task.taskKey);
              this.emitEvent({
                type: 'task.updated',
                runId,
                payload: { task: this.store.getAgentTask(task.id) },
              });
            }
          }),
        );
      }

      if (signal.aborted) {
        this.store.updateOrchestrationRun(runId, {
          status: 'cancelled',
          totalTokensIn,
          totalTokensOut,
          completedAt: new Date().toISOString(),
        });
        this.emitEvent({
          type: 'run.cancelled',
          runId,
          payload: { status: 'cancelled' },
        });
        return;
      }

      // Final Executive Synthesis across all completed tasks
      this.store.updateOrchestrationRun(runId, { status: 'synthesizing' });
      this.emitEvent({
        type: 'run.updated',
        runId,
        payload: { status: 'synthesizing' },
      });

      const refreshedTasks = taskRecords.map((t) => this.store.getAgentTask(t.id)!);
      const completedOutputs = refreshedTasks
        .filter((t) => t.status === 'completed')
        .map(
          (t) =>
            `## [${t.taskKey}] ${t.title} — ${t.agentName}\n${t.output}`,
        )
        .join('\n\n');

      if (!completedOutputs) {
        throw new Error('All orchestration tasks failed; no output to synthesize.');
      }

      const synthRes = await this.gateway.generate({
        providerId,
        model,
        temperature: 0.25,
        signal,
        systemInstruction:
          'You are the VYNTHERYX Executive Synthesizer. Integrate the verified outputs from all specialist agents into a clear, structured, actionable final deliverable. Highlight any unresolved risks or failed tasks transparently.',
        messages: [
          {
            role: 'user',
            content: `Mission Goal:\n${input.goal}\n\nAgent Deliverables:\n${completedOutputs}`,
          },
        ],
      });

      totalTokensIn += synthRes.tokensIn;
      totalTokensOut += synthRes.tokensOut;

      if (input.thinkspaceId) {
        const tsGraph = this.store.getThinkSpaceGraph(input.thinkspaceId);
        if (tsGraph) {
          this.store.createThinkSpaceNode(input.thinkspaceId, {
            type: 'agent_output',
            title: `Swarm Deliverable: ${input.goal.slice(0, 60)}`,
            content: synthRes.text,
            x: 160 + (tsGraph.nodes.length % 3) * 340,
            y: 160 + Math.floor(tsGraph.nodes.length / 3) * 230,
            metadata: { orchestrationRunId: runId },
          });
        }
      }

      const finalRun = this.store.updateOrchestrationRun(runId, {
        status: 'completed',
        finalSynthesis: synthRes.text,
        totalTokensIn,
        totalTokensOut,
        completedAt: new Date().toISOString(),
      });

      this.store.appendExecutionEvent({
        workspaceId: input.workspaceId,
        sourceType: 'orchestration',
        sourceId: runId,
        eventType: 'orchestration.completed',
        payload: {
          tasksCompleted: completedKeys.size,
          tasksFailed: failedKeys.size,
          totalTokens: totalTokensIn + totalTokensOut,
        },
      });

      this.emitEvent({
        type: 'run.completed',
        runId,
        payload: { run: finalRun },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.updateOrchestrationRun(runId, {
        status: signal.aborted ? 'cancelled' : 'failed',
        error: msg,
        completedAt: new Date().toISOString(),
      });
      this.store.appendExecutionEvent({
        workspaceId: input.workspaceId,
        sourceType: 'orchestration',
        sourceId: runId,
        eventType: 'orchestration.failed',
        payload: { error: msg },
      });
      this.emitEvent({
        type: signal.aborted ? 'run.cancelled' : 'run.failed',
        runId,
        payload: { error: msg },
      });
    }
  }
}
