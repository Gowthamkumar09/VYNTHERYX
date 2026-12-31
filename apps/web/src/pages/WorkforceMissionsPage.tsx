import type {
  AgentDefinitionDTO,
  AgentTaskDTO,
  ModularAgentManifestDTO,
  OrchestrationRunDTO,
  OrchestrationStrategy,
  ProviderDTO,
  ThinkSpaceDTO,
} from '@vyntheryx/shared';
import {
  Bot,
  Cpu,
  GitMerge,
  Loader2,
  Play,
  Plus,
  ShieldAlert,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { AgentIcon } from '../components/AgentIcon';
import { MarkdownView } from '../components/MarkdownView';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import {
  WorkflowChart,
  type WorkflowNode,
} from '../components/WorkflowChart';
import { api, isAuthError, type PersistedAgentSweep } from '../lib/api';

interface WorkforceMissionsPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  view: 'workforce' | 'missions';
  prefillGoal?: string;
  prefillThinkSpaceId?: string;
  onClearPrefill?: () => void;
  onNavigate: (s: NavSection) => void;
}

const AVAILABLE_TOOLS = [
  'memory_search',
  'memory_store',
  'calculator_eval',
  'json_transform',
  'web_fetch',
  'thinkspace_add_node',
];

export function WorkforceMissionsPage({
  workspaceId,
  providers,
  view,
  prefillGoal,
  prefillThinkSpaceId,
  onClearPrefill,
  onNavigate,
}: WorkforceMissionsPageProps) {
  const [agents, setAgents] = useState<AgentDefinitionDTO[]>([]);
  const [modularAgents, setModularAgents] = useState<ModularAgentManifestDTO[]>([]);
  const [verifySummary, setVerifySummary] = useState<{
    total: number;
    passed: number;
    failed: number;
  } | null>(null);
  const [verifyingModules, setVerifyingModules] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<
    Record<string, { ok: boolean; output: string }>
  >({});
  const [runs, setRuns] = useState<OrchestrationRunDTO[]>([]);
  // Per-agent sweep counters parsed server-side from committed
  // reports/daily sweep lines (DB task counters reset on restart).
  const [agentSweep, setAgentSweep] = useState<PersistedAgentSweep[]>([]);
  const [sweepSource, setSweepSource] = useState<string | null>(null);
  // Mission Control queue history, rehydrated server-side from the
  // bridged GitHub [Mission] issues after a host restart. This is the
  // durable mission history; orchestration runs above are live DB rows.
  const [missionHistory, setMissionHistory] = useState<
    Array<{
      id: string;
      goal: string;
      status: string;
      issue?: { number: number; url: string } | null;
      updatedAt?: string;
    }>
  >([]);
  const [missionHistoryLocked, setMissionHistoryLocked] = useState(false);
  const [thinkspaces, setThinkspaces] = useState<ThinkSpaceDTO[]>([]);
  const [activeRun, setActiveRun] = useState<OrchestrationRunDTO | null>(null);
  const [liveDeltas, setLiveDeltas] = useState<Record<string, string>>({});

  const [goal, setGoal] = useState('');
  const [strategy, setStrategy] =
    useState<OrchestrationStrategy>('adaptive_dag');
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [thinkspaceId, setThinkspaceId] = useState('');

  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showAgentModal, setShowAgentModal] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentRole, setAgentRole] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentTools, setAgentTools] = useState<string[]>([
    'memory_search',
    'calculator_eval',
  ]);

  const esRef = useRef<EventSource | null>(null);
  // Which run the live stream is attached to, so a page refresh (which
  // reloads the latest run from the server) re-subscribes exactly once
  // instead of leaving the progress view frozen on a stale snapshot.
  const subscribedRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (prefillGoal) {
      setGoal(prefillGoal);
      if (prefillThinkSpaceId) setThinkspaceId(prefillThinkSpaceId);
      onClearPrefill?.();
    }
  }, [prefillGoal, prefillThinkSpaceId]);

  const loadAll = async () => {
    // Each source settles independently: agents/registry are public,
    // orchestrations/thinkspaces/missions are operator-only. One 401
    // must not blank the whole workforce page for visitors.
    const [agtRes, regRes, runRes, tsRes, missionRes] = await Promise.all([
      api.listAgents(workspaceId).catch(() => ({
        agents: [] as AgentDefinitionDTO[],
        agentSweep: [] as PersistedAgentSweep[],
        sweepSource: undefined as string | undefined,
      })),
      api.getModularAgentsRegistry().catch(() => ({ agents: [] })),
      api.listOrchestrations(workspaceId).catch(() => ({ runs: [] })),
      api.listThinkSpaces(workspaceId).catch(() => ({ thinkspaces: [] })),
      api
        .missions()
        .then((res) => ({ missions: res.missions as typeof missionHistory, locked: false }))
        .catch((err) => ({ missions: [] as typeof missionHistory, locked: isAuthError(err) })),
    ]);
    setAgents(agtRes.agents);
    setAgentSweep(agtRes.agentSweep ?? []);
    setSweepSource(agtRes.sweepSource ?? null);
    setModularAgents(regRes.agents);
    setRuns(runRes.runs);
    setThinkspaces(tsRes.thinkspaces);
    setMissionHistory(missionRes.missions);
    setMissionHistoryLocked(missionRes.locked);
    if (selectedAgentIds.length === 0) {
      setSelectedAgentIds(agtRes.agents.map((a) => a.id));
    }
    if (runRes.runs.length > 0 && !activeRun) {
      setActiveRun(runRes.runs[0]);
    }
  };

  useEffect(() => {
    setActiveRun(null);
    setSelectedAgentIds([]);
    void loadAll();
    return () => {
      esRef.current?.close();
    };
  }, [workspaceId]);

  const subscribeToRun = (runId: string) => {
    subscribedRunIdRef.current = runId;
    esRef.current?.close();
    setLiveDeltas({});
    const es = new EventSource(`/api/v1/orchestrations/${runId}/stream`);
    esRef.current = es;

    const refreshRun = async () => {
      const { run } = await api.getOrchestration(runId);
      setActiveRun(run);
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
    };

    es.addEventListener('snapshot', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        run: OrchestrationRunDTO;
      };
      setActiveRun(data.run);
    });
    es.addEventListener('run.updated', () => void refreshRun());
    es.addEventListener('task.updated', () => void refreshRun());
    es.addEventListener('task.delta', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as {
        payload: { taskId: string; delta: string };
      };
      setLiveDeltas((prev) => ({
        ...prev,
        [data.payload.taskId]:
          (prev[data.payload.taskId] ?? '') + data.payload.delta,
      }));
    });
    es.addEventListener('run.completed', () => {
      void refreshRun();
      void loadAll();
      es.close();
    });
    es.addEventListener('run.failed', () => {
      void refreshRun();
      es.close();
    });
    es.addEventListener('run.cancelled', () => {
      void refreshRun();
      es.close();
    });
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim() || launching) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      const { run } = await api.startOrchestration({
        workspaceId,
        goal: goal.trim(),
        strategy,
        providerId: providerId || undefined,
        model: model.trim() || undefined,
        agentIds: selectedAgentIds.length > 0 ? selectedAgentIds : undefined,
        thinkspaceId: thinkspaceId || undefined,
      });
      setActiveRun(run);
      setRuns((prev) => [run, ...prev]);
      subscribeToRun(run.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleCancel = async () => {
    if (!activeRun) return;
    const { run } = await api.cancelOrchestration(activeRun.id);
    setActiveRun(run);
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim() || !agentRole.trim() || !agentPrompt.trim()) return;
    const { agent } = await api.createAgent({
      workspaceId,
      name: agentName.trim(),
      role: agentRole.trim(),
      description: agentDesc.trim(),
      systemPrompt: agentPrompt.trim(),
      enabledTools: agentTools,
      temperature: 0.3,
    });
    setAgents((prev) => [...prev, agent]);
    setSelectedAgentIds((prev) => [...prev, agent.id]);
    setAgentName('');
    setAgentRole('');
    setAgentDesc('');
    setAgentPrompt('');
    setShowAgentModal(false);
  };

  const handleDeleteAgent = async (id: string) => {
    await api.deleteAgent(id);
    setAgents((prev) => prev.filter((a) => a.id !== id));
    setSelectedAgentIds((prev) => prev.filter((x) => x !== id));
  };

  const isRunActive =
    activeRun &&
    (activeRun.status === 'pending' ||
      activeRun.status === 'planning' ||
      activeRun.status === 'running' ||
      activeRun.status === 'synthesizing');

  // Refresh survival: the run keeps executing on the server, but a page
  // refresh used to reload it as a frozen snapshot with no live stream,
  // so progress looked like it had quit. Re-subscribe whenever the
  // displayed run is still active and we are not already streaming it.
  const activeRunId = activeRun?.id ?? null;
  useEffect(() => {
    if (activeRunId && isRunActive && subscribedRunIdRef.current !== activeRunId) {
      subscribeToRun(activeRunId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRunId, isRunActive]);

  // Polling fallback while a run is active: covers a dropped SSE stream
  // (free-host restarts, proxy timeouts) so progress never freezes.
  useEffect(() => {
    if (!activeRunId || !isRunActive) return;
    const timer = window.setInterval(() => {
      void api
        .getOrchestration(activeRunId)
        .then(({ run }) => {
          setActiveRun(run);
          setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
        })
        .catch(() => {
          // Transient poll failure: keep the last snapshot, next tick retries.
        });
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [activeRunId, isRunActive]);

  if (view === 'workforce') {
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-white">
              VYNTHERYX Autonomous AI Workforce ({agents.length} Specialist Agents)
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Every specialist carries defined input/output schemas, authorized tools, temperature routing, and real SQLite performance telemetry.
              {agentSweep.length > 0 && (
                <>
                  {' '}DB counters reset on host restart, so cards also show
                  real sweep counters from {sweepSource ?? 'committed reports'}.
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button"
              disabled={verifyingModules}
              onClick={async () => {
                setVerifyingModules(true);
                setVerifyError(null);
                try {
                  const res = await api.verifyModularAgentsRegistry();
                  setVerifySummary({
                    total: res.verification.total,
                    passed: res.verification.passed,
                    failed: res.verification.failed,
                  });
                  setVerifyResults(
                    Object.fromEntries(
                      res.verification.results.map((r) => [
                        r.name.toLowerCase(),
                        { ok: r.ok, output: r.output || '' },
                      ]),
                    ),
                  );
                } catch (err) {
                  // Never swallow: a silent reset looked like the button
                  // did nothing. Say exactly what happened.
                  setVerifyError(
                    isAuthError(err)
                      ? 'Operator locked — unlock operator access first, then run the tests again.'
                      : err instanceof Error
                        ? `Agent tests did not finish: ${err.message}`
                        : 'Agent tests did not finish. Try again.',
                  );
                } finally {
                  setVerifyingModules(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
            >
              {verifyingModules ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wrench className="w-3.5 h-3.5" />
              )}
              {verifySummary
                ? `Verified ${verifySummary.passed}/${verifySummary.total} Agents`
                : `Run All ${modularAgents.length || agents.length} Agent Tests`}
            </button>
            <button type="button"
              onClick={() => setShowAgentModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Custom Agent
            </button>
            <button type="button"
              onClick={() => onNavigate('missions')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 hover:border-cyan-500/50 cursor-pointer"
            >
              <Cpu className="w-4 h-4 text-emerald-400" />
              Launch Mission
            </button>
          </div>
        </div>

        {verifyError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            {verifyError}
          </div>
        )}
        {verifySummary && !verifyError && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            Agent tests finished: {verifySummary.passed}/{verifySummary.total}{' '}
            passed
            {verifySummary.failed > 0
              ? `, ${verifySummary.failed} failed (see the badge on each card).`
              : '. Every agent card below shows its own result.'}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {agents.map((a) => {
            const mod = modularAgents.find(
              (m) => m.name.toLowerCase() === a.name.toLowerCase(),
            );
            return (
            <div
              key={a.id}
              className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                      <AgentIcon name={a.name} />
                    </div>
                    <div>
                      <div className="font-display text-sm font-semibold text-white">
                        {a.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {a.role} {a.isBuiltin ? '· Core' : '· Custom'}
                      </div>
                    </div>
                  </div>
                  {!a.isBuiltin && (
                    <button type="button"
                      onClick={() => void handleDeleteAgent(a.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  {a.description}
                </p>

                {mod && (
                  <div className="text-[10px] font-mono text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 rounded-lg">
                    Monorepo: {mod.relativeDirectory}
                    {mod.legacyStandaloneRepo ? ' (Consolidated)' : ''}
                  </div>
                )}

                {a.name.toLowerCase() in verifyResults && (
                  <div
                    className={`text-[10px] font-mono px-2 py-1 rounded-lg border ${
                      verifyResults[a.name.toLowerCase()].ok
                        ? 'text-emerald-200 bg-emerald-500/10 border-emerald-500/30'
                        : 'text-rose-200 bg-rose-500/10 border-rose-500/40'
                    }`}
                  >
                    {verifyResults[a.name.toLowerCase()].ok
                      ? '✓ Agent test passed'
                      : '✗ Agent test failed'}
                    {!verifyResults[a.name.toLowerCase()].ok &&
                      verifyResults[a.name.toLowerCase()].output && (
                        <pre className="mt-1 whitespace-pre-wrap break-words text-[9px] leading-snug opacity-80">
                          {verifyResults[a.name.toLowerCase()].output
                            .split('\n')
                            .filter(Boolean)
                            .slice(-6)
                            .join('\n')}
                        </pre>
                      )}
                  </div>
                )}

                <div className="flex flex-wrap gap-1">
                  {a.enabledTools.map((t) => (
                    <span
                      key={t}
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-cyan-300"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>

              {(() => {
                const sweep = agentSweep.find(
                  (s) => s.name.toLowerCase() === a.name.toLowerCase(),
                );
                const dbEmpty = a.tasksCompleted === 0 && a.tasksFailed === 0;
                return (
                  <div className="pt-2.5 border-t border-slate-800/70 space-y-1.5">
                    <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-slate-400">
                      <div>
                        <div className="text-slate-500">
                          {dbEmpty && sweep ? 'Sweep tasks' : 'Tasks'}
                        </div>
                        <div className="text-slate-200 font-semibold">
                          {dbEmpty && sweep
                            ? `${sweep.ok} ok / ${sweep.fail} fail`
                            : `${a.tasksCompleted} ok / ${a.tasksFailed} fail`}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Avg Lat</div>
                        <div className="text-slate-200 font-semibold">
                          {dbEmpty && sweep ? sweep.avgLatencyMs : a.avgLatencyMs}ms
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Tokens</div>
                        <div className="text-slate-200 font-semibold">
                          {a.totalTokens.toLocaleString()}
                        </div>
                      </div>
                    </div>
                    {sweep && (
                      <div className="text-[10px] font-mono text-slate-500">
                        Sweep history ({sweep.source}): {sweep.ok} ok /{' '}
                        {sweep.fail} fail over {sweep.runs} run(s)
                        {sweep.lastDate ? `, latest ${sweep.lastDate}` : ''}
                        {dbEmpty
                          ? ' · live DB counters reset on restart'
                          : ''}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            );
          })}
        </div>

        {showAgentModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => setShowAgentModal(false)}
          >
            <form
              onSubmit={handleCreateAgent}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3.5"
            >
              <h3 className="font-display text-base font-semibold text-white">
                Create Specialist Agent
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="Agent Name"
                  className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
                />
                <input
                  required
                  value={agentRole}
                  onChange={(e) => setAgentRole(e.target.value)}
                  placeholder="Role Title"
                  className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
                />
              </div>
              <input
                value={agentDesc}
                onChange={(e) => setAgentDesc(e.target.value)}
                placeholder="Capability summary..."
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              />
              <textarea
                required
                rows={4}
                value={agentPrompt}
                onChange={(e) => setAgentPrompt(e.target.value)}
                placeholder="System instruction..."
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white"
              />
              <div className="flex flex-wrap gap-2">
                {AVAILABLE_TOOLS.map((t) => {
                  const active = agentTools.includes(t);
                  return (
                    <button
                      type="button"
                      key={t}
                      onClick={() =>
                        setAgentTools((prev) =>
                          active ? prev.filter((x) => x !== t) : [...prev, t],
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg font-mono text-[10px] border cursor-pointer ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAgentModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Create Agent
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col xl:flex-row h-full min-h-0">
      <div className="w-full xl:w-72 border-b xl:border-b-0 xl:border-r border-slate-800/80 bg-[#090D16] flex flex-col max-h-60 xl:max-h-none shrink-0">
        <div className="p-3 border-b border-slate-800/80 flex items-center justify-between">
          <span className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
            Mission History ({runs.length + missionHistory.length})
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {runs.length === 0 && missionHistory.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500 space-y-2">
              <p>
                {missionHistoryLocked
                  ? 'Mission history is operator-only — unlock operator access to see rehydrated missions.'
                  : 'No live missions run yet.'}
              </p>
              <p>
                Queued Mission Control missions run in the daily engine and
                rehydrate from their bridged GitHub [Mission] issues after a
                host restart — their live workflow chart is on that page.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('mission_control')}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:border-emerald-400/60 cursor-pointer"
              >
                Open Mission Control chart
              </button>
            </div>
          ) : (
            runs.map((r) => (
              <button type="button"
                key={r.id}
                onClick={() => {
                  setActiveRun(r);
                  if (
                    r.status === 'pending' ||
                    r.status === 'planning' ||
                    r.status === 'running' ||
                    r.status === 'synthesizing'
                  ) {
                    subscribeToRun(r.id);
                  }
                }}
                className={`w-full text-left px-3 py-2 rounded-xl border transition cursor-pointer ${
                  activeRun?.id === r.id
                    ? 'bg-slate-800/90 border-slate-700 text-white'
                    : 'border-transparent text-slate-400 hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge status={r.status} size="xs" />
                  <span className="font-mono text-[10px] text-slate-500">
                    {r.tasks.length} tasks
                  </span>
                </div>
                <div className="text-xs font-medium truncate mt-1.5">
                  {r.goal}
                </div>
              </button>
            ))
          )}
          {missionHistory.length > 0 && (
            <div className="pt-2 space-y-1">
              <div className="px-2 font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Mission Control queue · rehydrated from GitHub [Mission]
                issues
              </div>
              {missionHistory.map((mh) => (
                <div
                  key={mh.id}
                  className="px-3 py-2 rounded-xl border border-slate-800/80 text-slate-300"
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge status={mh.status} size="xs" />
                    {mh.issue ? (
                      <a
                        href={mh.issue.url}
                        target="_blank"
                        rel="noreferrer noopener noreferrer"
                        className="font-mono text-[10px] text-cyan-300 hover:underline"
                      >
                        issue #{mh.issue.number}
                      </a>
                    ) : (
                      <span className="font-mono text-[10px] text-slate-500">
                        no GitHub issue yet
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-medium truncate mt-1.5">
                    {mh.goal}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {providers.length === 0 && (
          <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
        )}

        <form
          onSubmit={handleLaunch}
          className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-400" />
              <h1 className="font-display text-base font-semibold text-white">
                Multi-Agent DAG Mission Orchestrator
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={strategy}
                onChange={(e) =>
                  setStrategy(e.target.value as OrchestrationStrategy)
                }
                className="rounded-lg bg-[#07090F] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="adaptive_dag">Adaptive DAG</option>
                <option value="parallel_fanout">Parallel Fan-out</option>
                <option value="sequential">Sequential Chain</option>
              </select>

              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="rounded-lg bg-[#07090F] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="">Provider: Default</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Model override..."
                className="w-32 rounded-lg bg-[#07090F] border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-200"
              />

              {thinkspaces.length > 0 && (
                <select
                  value={thinkspaceId}
                  onChange={(e) => setThinkspaceId(e.target.value)}
                  className="rounded-lg bg-[#07090F] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="">ThinkSpace Output: None</option>
                  {thinkspaces.map((t) => (
                    <option key={t.id} value={t.id}>
                      Push to: {t.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <textarea
            rows={3}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Describe a mission for the 25-agent engineering organization..."
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] font-mono text-slate-400">
              {selectedAgentIds.length} specialist agent(s) active
            </span>
            <div className="flex items-center gap-2">
              {isRunActive && (
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-semibold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Abort
                </button>
              )}
              <button
                type="submit"
                disabled={!goal.trim() || launching}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-500 text-slate-950 text-xs font-semibold hover:brightness-110 disabled:opacity-40 cursor-pointer"
              >
                {launching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                Launch Mission
              </button>
            </div>
          </div>
        </form>

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {activeRun && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <GitMerge className="w-4 h-4 text-cyan-400" />
                  <span className="font-display text-sm font-semibold text-white">
                    Agent Dependency Network · {activeRun.strategy}
                  </span>
                  <StatusBadge status={activeRun.status} />
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Tokens:{' '}
                  {(
                    activeRun.totalTokensIn + activeRun.totalTokensOut
                  ).toLocaleString()}
                </div>
              </div>

              {activeRun.planRationale && (
                <p className="text-xs text-slate-300 bg-[#07090F] rounded-xl p-3 border border-slate-800/80">
                  <strong className="text-cyan-300 font-mono">
                    ORCHESTRATOR PLAN:
                  </strong>{' '}
                  {activeRun.planRationale}
                </p>
              )}

              {activeRun.error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
                  {activeRun.error}
                </div>
              )}


              {/* Live n8n-style workflow chart: goal -> agent tasks
                  (real dependsOn edges) -> synthesis. Node status is
                  the run's real status, refreshed by SSE + polling,
                  so running agents glow and connectors animate. */}
              <WorkflowChart
                title={`Live workflow · ${activeRun.goal}`}
                live={Boolean(isRunActive)}
                nodes={((): WorkflowNode[] => {
                  const taskIds = new Set(activeRun.tasks.map((t) => t.taskKey));
                  const dependedOn = new Set(
                    activeRun.tasks.flatMap((t) => t.dependsOn),
                  );
                  const leaves = activeRun.tasks
                    .filter((t) => !dependedOn.has(t.taskKey))
                    .map((t) => t.taskKey);
                  return [
                    {
                      id: '__goal',
                      title: activeRun.goal,
                      subtitle: 'Mission goal',
                      status:
                        activeRun.status === 'completed'
                          ? 'completed'
                          : activeRun.status === 'failed'
                            ? 'failed'
                            : activeRun.status === 'cancelled'
                              ? 'cancelled'
                              : 'running',
                      badge: activeRun.strategy,
                      detail: activeRun.planRationale || undefined,
                      dependsOn: [],
                      kind: 'goal' as const,
                    },
                    ...activeRun.tasks.map((task) => ({
                      id: task.taskKey,
                      title: task.title,
                      subtitle: task.agentName,
                      status: task.status,
                      badge: task.taskKey,
                      detail:
                        task.error ??
                        task.instruction,
                      dependsOn:
                        task.dependsOn.filter((d) => taskIds.has(d)).length > 0
                          ? task.dependsOn.filter((d) => taskIds.has(d))
                          : ['__goal'],
                      kind: 'agent' as const,
                    })),
                    {
                      id: '__synthesis',
                      title: 'Verified synthesis',
                      subtitle: 'Orchestrator',
                      status:
                        activeRun.status === 'completed'
                          ? 'completed'
                          : activeRun.status === 'synthesizing'
                            ? 'synthesizing'
                            : activeRun.status === 'failed'
                              ? 'failed'
                              : activeRun.status === 'cancelled'
                                ? 'cancelled'
                                : 'pending',
                      detail:
                        'Final answer is assembled only from completed agent tasks.',
                      dependsOn: leaves.length > 0 ? leaves : ['__goal'],
                      kind: 'ship' as const,
                    },
                  ];
                })()}
              />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
                {activeRun.tasks.map((task: AgentTaskDTO) => {
                  const preview = task.output || liveDeltas[task.id] || '';
                  return (
                    <div
                      key={task.id}
                      className="rounded-xl border border-slate-800 bg-[#080B12] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300">
                              {task.taskKey}
                            </span>
                            <span className="text-xs font-semibold text-white">
                              {task.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                            <Bot className="w-3 h-3 text-violet-400" />
                            <span>{task.agentName}</span>
                            {task.dependsOn.length > 0 && (
                              <span className="font-mono text-[10px] text-slate-500">
                                ← [{task.dependsOn.join(', ')}]
                              </span>
                            )}
                          </div>
                        </div>
                        <StatusBadge status={task.status} size="xs" />
                      </div>

                      <div className="text-[11px] text-slate-400">
                        {task.instruction}
                      </div>

                      {task.toolTrace.length > 0 && (
                        <div className="space-y-1">
                          {task.toolTrace.map((tr, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between text-[10px] font-mono px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-300"
                            >
                              <span className="inline-flex items-center gap-1">
                                <Wrench className="w-3 h-3 text-cyan-400" />
                                {tr.tool}
                              </span>
                              <span>
                                {tr.ok ? 'OK' : 'ERR'} · {tr.durationMs}ms
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {preview && (
                        <div className="max-h-56 overflow-y-auto rounded-lg bg-[#05070B] border border-slate-800/80 p-3">
                          <MarkdownView content={preview} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {activeRun.finalSynthesis && (
              <div className="rounded-2xl border border-emerald-500/35 bg-gradient-to-b from-[#0B1718] to-[#0B1018] p-5 space-y-3">
                <h2 className="font-display text-sm font-semibold text-emerald-200">
                  Verified Mission Synthesis
                </h2>
                <MarkdownView content={activeRun.finalSynthesis} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
