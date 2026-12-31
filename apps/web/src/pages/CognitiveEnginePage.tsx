import type {
  CognitiveDepth,
  CognitiveMode,
  CognitiveSessionDTO,
  CognitiveStepDTO,
  CognitiveStepType,
  ProviderDTO,
  ThinkSpaceDTO,
} from '@vyntheryx/shared';
import {
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  Database,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { MarkdownView } from '../components/MarkdownView';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface CognitiveEnginePageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  onNavigate: (s: NavSection) => void;
}

const RESPONSE_MODES: Array<{ value: CognitiveMode; label: string }> = [
  { value: 'auto', label: 'Auto (Intelligent Routing)' },
  { value: 'quick_answer', label: '1. Quick Answer' },
  { value: 'deep_analysis', label: '2. Deep Analysis' },
  { value: 'brainstorming', label: '3. Brainstorming' },
  { value: 'research', label: '4. Research' },
  { value: 'engineering', label: '5. Engineering' },
  { value: 'coding', label: '6. Coding' },
  { value: 'debugging', label: '7. Debugging' },
  { value: 'strategic_planning', label: '8. Strategic Planning' },
  { value: 'autonomous_execution', label: '9. Autonomous Execution' },
];

const STEP_META: Record<
  CognitiveStepType,
  { label: string; badgeClass: string; defaultOpen: boolean }
> = {
  intent_classification: {
    label: 'Intent & Constraints',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    defaultOpen: true,
  },
  memory_recall: {
    label: 'Memory Recall',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    defaultOpen: false,
  },
  decompose: {
    label: 'Goal & Alternatives',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    defaultOpen: true,
  },
  reasoning: {
    label: 'Analytical Draft',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    defaultOpen: false,
  },
  tool_call: {
    label: 'Tool Invocation',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    defaultOpen: false,
  },
  tool_result: {
    label: 'Tool Output',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    defaultOpen: false,
  },
  critique: {
    label: 'Verification Audit',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    defaultOpen: false,
  },
  clarification: {
    label: 'Clarification Needed',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
    defaultOpen: true,
  },
  synthesize: {
    label: 'Verified Final Synthesis',
    badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40',
    defaultOpen: true,
  },
  memory_write: {
    label: 'Memory Consolidated',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    defaultOpen: false,
  },
  error: {
    label: 'Execution Error',
    badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-500/40',
    defaultOpen: true,
  },
};

export function CognitiveEnginePage({
  workspaceId,
  providers,
  onNavigate,
}: CognitiveEnginePageProps) {
  const [sessions, setSessions] = useState<CognitiveSessionDTO[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [steps, setSteps] = useState<CognitiveStepDTO[]>([]);
  const [thinkspaces, setThinkspaces] = useState<ThinkSpaceDTO[]>([]);

  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<CognitiveMode>('auto');
  const [depth, setDepth] = useState<CognitiveDepth>('balanced');
  const [providerId, setProviderId] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [enableTools, setEnableTools] = useState(true);
  const [enableMemoryRecall, setEnableMemoryRecall] = useState(true);
  const [autoConsolidateMemory, setAutoConsolidateMemory] = useState(true);
  const [thinkspaceId, setThinkspaceId] = useState('');

  const [running, setRunning] = useState(false);
  const [streamingPhase, setStreamingPhase] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [persistenceNote, setPersistenceNote] = useState<string>('');
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadSessions = async () => {
    const [sessRes, tsRes] = await Promise.all([
      api.listCognitiveSessions(workspaceId),
      api.listThinkSpaces(workspaceId),
    ]);
    setSessions(sessRes.sessions);
    setPersistenceNote(sessRes.persistence?.note ?? '');
    setThinkspaces(tsRes.thinkspaces);
    if (sessRes.sessions.length > 0 && !activeSessionId) {
      setActiveSessionId(sessRes.sessions[0].id);
    }
  };

  useEffect(() => {
    setActiveSessionId(null);
    setSteps([]);
    void loadSessions();
  }, [workspaceId]);

  useEffect(() => {
    if (!activeSessionId) {
      setSteps([]);
      return;
    }
    api
      .getCognitiveSession(activeSessionId)
      .then((res) => setSteps(res.steps))
      .catch(() => setSteps([]));
  }, [activeSessionId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [steps.length, streamingText]);

  const handleRun = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!prompt.trim() || running) return;
    setErrorMsg(null);
    setRunning(true);
    setStreamingText('');
    setStreamingPhase(null);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const submittedPrompt = prompt.trim();
    setPrompt('');

    try {
      await api.streamCognitiveRun(
        {
          workspaceId,
          sessionId: activeSessionId ?? undefined,
          prompt: submittedPrompt,
          providerId: providerId || undefined,
          model: model.trim() || undefined,
          depth,
          mode,
          enableTools,
          enableMemoryRecall,
          autoConsolidateMemory,
          thinkspaceId: thinkspaceId || undefined,
        },
        (eventName, data) => {
          if (eventName === 'session') {
            const sess = data.session as CognitiveSessionDTO;
            setActiveSessionId(sess.id);
            setSessions((prev) => [
              sess,
              ...prev.filter((s) => s.id !== sess.id),
            ]);
          } else if (eventName === 'step.created') {
            const step = data.step as CognitiveStepDTO;
            setStreamingText('');
            setStreamingPhase(null);
            setSteps((prev) => [...prev, step]);
          } else if (eventName === 'step.delta') {
            const phase = String(data.phase || 'reasoning');
            const delta = String(data.delta || '');
            setStreamingPhase(phase);
            setStreamingText((prev) => prev + delta);
          } else if (eventName === 'error') {
            setErrorMsg(String(data.message || 'Cognitive run failed'));
          }
        },
        ctrl.signal,
      );
      await loadSessions();
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRunning(false);
      setStreamingPhase(null);
      setStreamingText('');
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const handleDeleteSession = async (id: string) => {
    await api.deleteCognitiveSession(id);
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setSteps([]);
    }
    await loadSessions();
  };

  const toggleStep = (step: CognitiveStepDTO) => {
    const defaultOpen = STEP_META[step.type]?.defaultOpen ?? false;
    setExpandedSteps((prev) => ({
      ...prev,
      [step.id]: !(prev[step.id] ?? defaultOpen),
    }));
  };

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      <div className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-800/80 bg-[#090D16] flex flex-col max-h-48 lg:max-h-none shrink-0">
        <div className="p-3 border-b border-slate-800/80 flex items-center justify-between">
          <span className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
            AI Sessions
          </span>
          <button type="button"
            onClick={() => {
              setActiveSessionId(null);
              setSteps([]);
              setErrorMsg(null);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium hover:bg-cyan-500/25 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            New
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sessions.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
              No sessions yet.
            </div>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                onClick={() => setActiveSessionId(s.id)}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer transition ${
                  activeSessionId === s.id
                    ? 'bg-slate-800/90 text-white border border-slate-700/80'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60 border border-transparent'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{s.title}</div>
                  <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                    {s.mode || 'auto'} · {s.status}
                  </div>
                </div>
                <button type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteSession(s.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-500 hover:text-rose-400 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="px-4 sm:px-6 py-3 border-b border-slate-800/80 bg-[#0A0E17]/90 flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 mr-auto">
            <BrainCircuit className="w-4 h-4 text-cyan-400" />
            <span className="font-display text-sm font-semibold text-white">
              VYNTHERYX AI Workspace & Cognitive Engine
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as CognitiveMode)}
              className="rounded-lg bg-[#111827] border border-cyan-500/35 px-2.5 py-1.5 text-xs text-cyan-200"
            >
              {RESPONSE_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              value={depth}
              onChange={(e) => setDepth(e.target.value as CognitiveDepth)}
              className="rounded-lg bg-[#111827] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="fast">Depth: Fast</option>
              <option value="balanced">Depth: Balanced</option>
              <option value="deep">Depth: Deep Verification</option>
            </select>

            <select
              value={providerId}
              onChange={(e) => setProviderId(e.target.value)}
              className="rounded-lg bg-[#111827] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200"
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
              className="w-32 rounded-lg bg-[#111827] border border-slate-700/80 px-2.5 py-1.5 text-xs font-mono text-slate-200"
            />
          </div>

          <div className="w-full flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableTools}
                onChange={(e) => setEnableTools(e.target.checked)}
                className="accent-cyan-400"
              />
              <Wrench className="w-3 h-3 text-cyan-400" />
              Tools
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableMemoryRecall}
                onChange={(e) => setEnableMemoryRecall(e.target.checked)}
                className="accent-cyan-400"
              />
              <Database className="w-3 h-3 text-amber-400" />
              Context Recall
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoConsolidateMemory}
                onChange={(e) => setAutoConsolidateMemory(e.target.checked)}
                className="accent-cyan-400"
              />
              <Sparkles className="w-3 h-3 text-emerald-400" />
              Consolidate Memory
            </label>
            {thinkspaces.length > 0 && (
              <select
                value={thinkspaceId}
                onChange={(e) => setThinkspaceId(e.target.value)}
                className="rounded bg-[#111827] border border-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
              >
                <option value="">ThinkSpace: Auto</option>
                {thinkspaces.map((t) => (
                  <option key={t.id} value={t.id}>
                    Canvas: {t.title}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {providers.length === 0 && (
            <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
          )}

          {persistenceNote && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 text-xs text-amber-100">
              {persistenceNote}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {steps.length === 0 && !running ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-16 px-4">
              <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mb-4">
                <BrainCircuit className="w-6 h-6 text-cyan-400" />
              </div>
              <h2 className="font-display text-lg font-semibold text-white">
                9-Mode Adaptive Cognitive Engine
              </h2>
              <p className="text-xs text-slate-400 max-w-md mt-1.5 leading-relaxed">
                Select Auto-Routing or pick any mode (Quick Answer, Deep Analysis, Brainstorming, Research, Engineering, Coding, Debugging, Strategic Planning, Autonomous Execution).
              </p>
            </div>
          ) : (
            steps.map((step) => {
              const meta = STEP_META[step.type] ?? STEP_META.reasoning;
              const isOpen = expandedSteps[step.id] ?? meta.defaultOpen;
              const isSynthesis = step.type === 'synthesize';

              return (
                <div
                  key={step.id}
                  className={`rounded-2xl border transition ${
                    isSynthesis
                      ? 'border-cyan-500/35 bg-gradient-to-b from-[#0E1626] to-[#0B101B]'
                      : 'border-slate-800/90 bg-[#0C1018]'
                  }`}
                >
                  <button type="button"
                    onClick={() => toggleStep(step)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span
                        className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-full border shrink-0 ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {step.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500 shrink-0">
                      {step.latencyMs > 0 && <span>{step.latencyMs}ms</span>}
                      {step.tokensIn + step.tokensOut > 0 && (
                        <span>{step.tokensIn + step.tokensOut} tok</span>
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-4 pt-1 border-t border-slate-800/60">
                      {step.type === 'tool_call' || step.type === 'tool_result' ? (
                        <pre className="text-xs font-mono text-cyan-200/90 bg-[#06080D] p-3 rounded-xl border border-slate-800 overflow-x-auto">
                          {step.content}
                        </pre>
                      ) : (
                        <MarkdownView content={step.content} />
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {running && (
            <div className="rounded-2xl border border-cyan-500/35 bg-[#0C1320] p-4 space-y-2">
              <div className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
                <StatusBadge status={streamingPhase || 'running'} size="xs" />
                <span className="text-xs text-slate-300 font-mono">
                  Executing live cognitive pipeline...
                </span>
              </div>
              {streamingText && <MarkdownView content={streamingText} />}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={handleRun}
          className="p-4 border-t border-slate-800/80 bg-[#0A0E17]"
        >
          <div className="max-w-5xl mx-auto flex gap-3 items-end">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  void handleRun();
                }
              }}
              placeholder="Ask, analyze, architect, debug, or brainstorm... (Ctrl+Enter to execute)"
              className="flex-1 resize-none rounded-xl bg-[#07090F] border border-slate-800 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
            />
            {running ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-semibold cursor-pointer"
              >
                <Square className="w-4 h-4" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!prompt.trim()}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-slate-950 text-xs font-semibold hover:brightness-110 disabled:opacity-40 transition cursor-pointer"
              >
                <Send className="w-4 h-4" />
                Execute
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
