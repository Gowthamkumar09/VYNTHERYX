import type {
  ProviderDTO,
  ThinkSpaceDTO,
  ThinkSpaceEdgeDTO,
  ThinkSpaceEdgeType,
  ThinkSpaceLabSessionDTO,
  ThinkSpaceNodeDTO,
  ThinkSpaceNodeType,
} from '@vyntheryx/shared';
import {
  Cpu,
  FlaskConical,
  GitBranch,
  Hammer,
  Link2,
  Loader2,
  Maximize2,
  Network,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { api } from '../lib/api';

interface ThinkSpacePageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  onNavigate: (s: NavSection) => void;
  onLaunchSwarmFromCanvas: (goal: string, thinkspaceId: string) => void;
  onConvertIdeaToProject: (prompt: string, labSessionId?: string) => void;
}

const NODE_COLORS: Record<ThinkSpaceNodeType, string> = {
  hypothesis: 'border-cyan-500/45 bg-[#0D1626]',
  evidence: 'border-emerald-500/45 bg-[#0B1916]',
  question: 'border-amber-500/45 bg-[#19140B]',
  synthesis: 'border-violet-500/50 bg-[#150F26]',
  agent_output: 'border-indigo-500/45 bg-[#101428]',
  note: 'border-slate-600/60 bg-[#111622]',
};

const NODE_BADGE: Record<ThinkSpaceNodeType, string> = {
  hypothesis: 'bg-cyan-500/15 text-cyan-300',
  evidence: 'bg-emerald-500/15 text-emerald-300',
  question: 'bg-amber-500/15 text-amber-300',
  synthesis: 'bg-violet-500/20 text-violet-300',
  agent_output: 'bg-indigo-500/20 text-indigo-300',
  note: 'bg-slate-700/60 text-slate-300',
};

const EDGE_COLORS: Record<ThinkSpaceEdgeType, string> = {
  supports: '#10b981',
  contradicts: '#f43f5e',
  derives: '#22d3ee',
  refines: '#f59e0b',
  depends_on: '#8b5cf6',
};

export function ThinkSpacePage({
  workspaceId,
  providers,
  onNavigate,
  onLaunchSwarmFromCanvas,
  onConvertIdeaToProject,
}: ThinkSpacePageProps) {
  const [viewTab, setViewTab] = useState<'canvas' | 'lab'>('lab');
  const [spaces, setSpaces] = useState<ThinkSpaceDTO[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [nodes, setNodes] = useState<ThinkSpaceNodeDTO[]>([]);
  const [edges, setEdges] = useState<ThinkSpaceEdgeDTO[]>([]);
  const [labSessions, setLabSessions] = useState<ThinkSpaceLabSessionDTO[]>([]);
  const [activeLab, setActiveLab] = useState<ThinkSpaceLabSessionDTO | null>(
    null,
  );

  // Innovation Lab form state
  const [labIdea, setLabIdea] = useState('');
  const [labConstraints, setLabConstraints] = useState('');
  const [labRunning, setLabRunning] = useState(false);

  // Spatial canvas state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [connectRelation, setConnectRelation] =
    useState<ThinkSpaceEdgeType>('derives');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [persistenceNote, setPersistenceNote] = useState<string>('');
  const [newSpaceTitle, setNewSpaceTitle] = useState('');
  const [showNewSpace, setShowNewSpace] = useState(false);

  const dragRef = useRef<{
    nodeId?: string;
    panning?: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const loadSpaces = async (selectId?: string) => {
    const res = await api.listThinkSpaces(workspaceId);
    setPersistenceNote(res.persistence?.note ?? '');
    setSpaces(res.thinkspaces);
    const target =
      selectId ||
      (res.thinkspaces.some((s) => s.id === activeId)
        ? activeId
        : res.thinkspaces[0]?.id || '');
    setActiveId(target);
  };

  const loadGraphAndLabs = async (id: string) => {
    if (!id) {
      setNodes([]);
      setEdges([]);
      setLabSessions([]);
      return;
    }
    const [g, labsRes] = await Promise.all([
      api.getThinkSpace(id),
      api.listThinkSpaceLabs(id),
    ]);
    setNodes(g.nodes);
    setEdges(g.edges);
    setLabSessions(labsRes.sessions);
    if (labsRes.sessions.length > 0 && !activeLab) {
      setActiveLab(labsRes.sessions[0]);
    }
  };

  useEffect(() => {
    setSelectedIds([]);
    setActiveLab(null);
    void loadSpaces();
  }, [workspaceId]);

  useEffect(() => {
    if (activeId) void loadGraphAndLabs(activeId);
  }, [activeId]);

  const handleRunLab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !labIdea.trim() || labRunning) return;
    setErrorMsg(null);
    setLabRunning(true);
    try {
      const { lab } = await api.runThinkSpaceLab(activeId, {
        idea: labIdea.trim(),
        constraints: labConstraints.trim(),
      });
      setActiveLab(lab);
      setLabIdea('');
      setLabConstraints('');
      await loadGraphAndLabs(activeId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLabRunning(false);
    }
  };

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSpaceTitle.trim()) return;
    const { thinkspace } = await api.createThinkSpace({
      workspaceId,
      title: newSpaceTitle.trim(),
    });
    setNewSpaceTitle('');
    setShowNewSpace(false);
    await loadSpaces(thinkspace.id);
  };

  const handleAddNode = async (type: ThinkSpaceNodeType = 'hypothesis') => {
    if (!activeId) return;
    const offset = nodes.length * 36;
    const { node } = await api.createThinkSpaceNode(activeId, {
      type,
      title: `New ${type.replace('_', ' ')}`,
      content: 'Edit this node in the inspector.',
      x: Math.round(140 + (offset % 320) - pan.x),
      y: Math.round(120 + (offset % 240) - pan.y),
    });
    setNodes((prev) => [...prev, node]);
    setSelectedIds([node.id]);
  };

  const handlePointerDownNode = (
    e: React.PointerEvent,
    node: ThinkSpaceNodeDTO,
  ) => {
    e.stopPropagation();
    if (connectFromId) {
      if (connectFromId !== node.id) {
        void api
          .createThinkSpaceEdge(activeId, {
            sourceNodeId: connectFromId,
            targetNodeId: node.id,
            relation: connectRelation,
            label: connectRelation,
          })
          .then(({ edge }) => setEdges((prev) => [...prev, edge]));
      }
      setConnectFromId(null);
      return;
    }

    if (e.shiftKey) {
      setSelectedIds((prev) =>
        prev.includes(node.id)
          ? prev.filter((x) => x !== node.id)
          : [...prev, node.id],
      );
    } else {
      setSelectedIds([node.id]);
    }

    dragRef.current = {
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  };

  const handlePointerDownCanvas = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget) return;
    setSelectedIds([]);
    dragRef.current = {
      panning: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / zoom;
    const dy = (e.clientY - d.startY) / zoom;
    if (d.panning) {
      setPan({
        x: d.origX + (e.clientX - d.startX),
        y: d.origY + (e.clientY - d.startY),
      });
      return;
    }
    if (d.nodeId) {
      const nx = Math.round(d.origX + dx);
      const ny = Math.round(d.origY + dy);
      setNodes((prev) =>
        prev.map((n) => (n.id === d.nodeId ? { ...n, x: nx, y: ny } : n)),
      );
    }
  };

  const handlePointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.nodeId && activeId) {
      const moved = nodes.find((n) => n.id === d.nodeId);
      if (moved && (moved.x !== d.origX || moved.y !== d.origY)) {
        void api.updateThinkSpaceNode(activeId, moved.id, {
          x: moved.x,
          y: moved.y,
        });
      }
    }
  };

  const primarySelected =
    selectedIds.length === 1
      ? nodes.find((n) => n.id === selectedIds[0]) ?? null
      : null;

  const handleSaveNodePatch = async (
    nodeId: string,
    patch: Partial<{ type: ThinkSpaceNodeType; title: string; content: string }>,
  ) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    );
    await api.updateThinkSpaceNode(activeId, nodeId, patch);
  };

  const handleDeleteSelected = async () => {
    for (const id of selectedIds) {
      await api.deleteThinkSpaceNode(activeId, id);
    }
    setSelectedIds([]);
    await loadGraphAndLabs(activeId);
  };

  const handleAiAction = async (
    action: 'expand' | 'synthesize' | 'critique' | 'alternatives',
  ) => {
    if (!activeId || selectedIds.length === 0) return;
    setErrorMsg(null);
    setStatusBanner(null);
    setAiLoading(action);
    try {
      const res = await api.runThinkSpaceAi(activeId, {
        action,
        nodeIds: selectedIds,
        instruction: aiInstruction.trim() || undefined,
      });
      await loadGraphAndLabs(activeId);
      setStatusBanner(res.rationale);
      setAiInstruction('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setAiLoading(null);
    }
  };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header Bar */}
      <div className="px-4 py-2.5 border-b border-slate-800/80 bg-[#0A0E17] flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-2">
          <Network className="w-4 h-4 text-violet-400" />
          <select
            value={activeId}
            onChange={(e) => setActiveId(e.target.value)}
            className="rounded-lg bg-[#111827] border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-white"
          >
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <button type="button"
            onClick={() => setShowNewSpace((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-700/80 text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            + Space
          </button>
        </div>

        {showNewSpace && (
          <form onSubmit={handleCreateSpace} className="flex items-center gap-1.5">
            <input
              value={newSpaceTitle}
              onChange={(e) => setNewSpaceTitle(e.target.value)}
              placeholder="ThinkSpace title..."
              className="rounded-lg bg-[#07090F] border border-slate-700 px-2.5 py-1 text-xs text-white"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              Create
            </button>
          </form>
        )}

        <div className="flex items-center rounded-xl bg-[#07090F] border border-slate-800 p-0.5 ml-auto sm:ml-2">
          <button type="button"
            onClick={() => setViewTab('lab')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
              viewTab === 'lab'
                ? 'bg-violet-500/20 text-violet-200 border border-violet-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            8-Role Innovation Lab
          </button>
          <button type="button"
            onClick={() => setViewTab('canvas')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
              viewTab === 'canvas'
                ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            Spatial Graph ({nodes.length})
          </button>
        </div>

        {viewTab === 'canvas' && (
          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            <button type="button"
              onClick={() => void handleAddNode('hypothesis')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-200 text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Node
            </button>
            <button type="button"
              disabled={selectedIds.length === 0}
              onClick={() => setConnectFromId(selectedIds[0] ?? null)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer disabled:opacity-40 ${
                connectFromId
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'border-slate-700 text-slate-300'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              {connectFromId ? 'Pick Target...' : 'Connect'}
            </button>
            {connectFromId && (
              <select
                value={connectRelation}
                onChange={(e) =>
                  setConnectRelation(e.target.value as ThinkSpaceEdgeType)
                }
                className="rounded-lg bg-[#111827] border border-amber-500/40 px-2 py-1 text-xs text-amber-200"
              >
                <option value="derives">derives</option>
                <option value="supports">supports</option>
                <option value="contradicts">contradicts</option>
                <option value="refines">refines</option>
                <option value="depends_on">depends_on</option>
              </select>
            )}
            <button type="button"
              disabled={selectedIds.length === 0 || aiLoading !== null}
              onClick={() => void handleAiAction('expand')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs disabled:opacity-40 cursor-pointer"
            >
              {aiLoading === 'expand' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitBranch className="w-3.5 h-3.5" />}
              Expand
            </button>
            <button type="button"
              disabled={selectedIds.length === 0 || aiLoading !== null}
              onClick={() => void handleAiAction('alternatives')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-xs disabled:opacity-40 cursor-pointer"
            >
              Alternatives
            </button>
            <button type="button"
              disabled={selectedIds.length === 0 || aiLoading !== null}
              onClick={() => void handleAiAction('critique')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs disabled:opacity-40 cursor-pointer"
            >
              Critique
            </button>
            <button type="button"
              disabled={selectedIds.length === 0 || aiLoading !== null}
              onClick={() => void handleAiAction('synthesize')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-500/20 border border-violet-500/40 text-violet-200 text-xs disabled:opacity-40 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Synthesize
            </button>
            <button type="button"
              disabled={nodes.length === 0}
              onClick={() => {
                const picked =
                  selectedIds.length > 0
                    ? nodes.filter((n) => selectedIds.includes(n.id))
                    : nodes;
                onLaunchSwarmFromCanvas(
                  `Analyze and execute based on ThinkSpace graph:\n\n${picked.map((n) => `[${n.type}] ${n.title}: ${n.content}`).join('\n')}`,
                  activeId,
                );
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-xs disabled:opacity-40 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5" />
              Swarm
            </button>
          </div>
        )}
      </div>

      {providers.length === 0 && (
        <div className="p-3 border-b border-slate-800/80">
          <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
        </div>
      )}

      {persistenceNote && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 text-xs text-amber-100">
          {persistenceNote}
        </div>
      )}
      {(errorMsg || statusBanner) && (
        <div
          className={`px-4 py-2 text-xs border-b ${
            errorMsg
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-cyan-500/10 border-cyan-500/25 text-cyan-200'
          }`}
        >
          {errorMsg || statusBanner}
        </div>
      )}

      {/* TAB 1: 8-ROLE INNOVATION LAB */}
      {viewTab === 'lab' ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-7xl mx-auto w-full space-y-6">
          <form
            onSubmit={handleRunLab}
            className="rounded-2xl border border-violet-500/30 bg-[#0C1018] p-5 space-y-3"
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-violet-400" />
                <div>
                  <h2 className="font-display text-base font-bold text-white">
                    VYNTHERYX ThinkSpace — 8-Role AI Research & Innovation Lab
                  </h2>
                  <p className="text-xs text-slate-400">
                    Innovator · Architect · Critic · Researcher · Strategist · Optimiser · Risk Analyst · Final Decision Agent
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <textarea
                required
                rows={3}
                value={labIdea}
                onChange={(e) => setLabIdea(e.target.value)}
                placeholder="Describe an idea or engineering challenge (e.g. 'Autonomous multi-currency treasury management platform for remote startups')..."
                className="md:col-span-2 rounded-xl bg-[#07090F] border border-slate-800 p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500/60"
              />
              <textarea
                rows={3}
                value={labConstraints}
                onChange={(e) => setLabConstraints(e.target.value)}
                placeholder="Optional constraints (budget, compliance, latency, target stack)..."
                className="rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500/60"
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono text-slate-500">
                Also syncs discovery branches automatically onto the Spatial Graph canvas.
              </span>
              <button
                type="submit"
                disabled={labRunning || !labIdea.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-500 to-cyan-500 text-slate-950 text-xs font-semibold hover:brightness-110 disabled:opacity-40 cursor-pointer"
              >
                {labRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                {labRunning ? 'Running 8-Role Evaluation...' : 'Launch Innovation Lab'}
              </button>
            </div>
          </form>

          {labSessions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {labSessions.map((ls) => (
                <button type="button"
                  key={ls.id}
                  onClick={() => setActiveLab(ls)}
                  className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer ${
                    activeLab?.id === ls.id
                      ? 'bg-violet-500/20 border-violet-500/45 text-white'
                      : 'bg-[#0C1018] border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {ls.idea.slice(0, 42)} ({ls.feasibility.overallScore}/100)
                </button>
              ))}
            </div>
          )}

          {activeLab && (
            <div className="space-y-6">
              {/* Feasibility Scorecard + Final Recommendation + Convert Button */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-white">
                      Feasibility Scorecard
                    </h3>
                    <span className="font-display text-xl font-bold text-cyan-300">
                      {activeLab.feasibility.overallScore}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    {[
                      ['Technical Feasibility', activeLab.feasibility.technicalFeasibility],
                      ['Market Utility', activeLab.feasibility.marketUtility],
                      ['Build Simplicity', activeLab.feasibility.implementationComplexity],
                      ['Security Readiness', activeLab.feasibility.securityReadiness],
                    ].map(([label, score]) => (
                      <div
                        key={String(label)}
                        className="rounded-xl bg-[#07090F] border border-slate-800 p-2.5"
                      >
                        <div className="text-[11px] text-slate-400">{label}</div>
                        <div className="font-mono text-base font-bold text-white mt-0.5">
                          {score}/100
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    {activeLab.feasibility.criteriaNotes.map((cn, idx) => (
                      <div key={idx} className="text-[11px] text-slate-300">
                        <strong className="text-cyan-300">{cn.criterion} ({cn.score}):</strong>{' '}
                        {cn.rationale}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-7 rounded-2xl border border-emerald-500/30 bg-[#0C1418] p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <h3 className="font-display text-sm font-semibold text-emerald-300">
                      Problem Discovery & Final Decision
                    </h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {activeLab.problemDiscovery}
                    </p>
                    <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-slate-200 leading-relaxed">
                      <strong className="text-emerald-300">Final Recommendation:</strong>{' '}
                      {activeLab.finalRecommendation}
                    </div>
                    <div>
                      <div className="text-[11px] font-mono text-slate-400 mb-1">
                        Implementation Roadmap
                      </div>
                      <ol className="list-decimal list-inside text-xs text-slate-300 space-y-1">
                        {activeLab.implementationRoadmap.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                    <span className="font-mono text-[10px] text-slate-400">
                      {activeLab.convertedAppId
                        ? `Converted to App ID: ${activeLab.convertedAppId}`
                        : 'Ready to convert into an executable application'}
                    </span>
                    <button type="button"
                      onClick={() =>
                        onConvertIdeaToProject(
                          `${activeLab.idea}\n\nRecommended Architecture & Scope:\n${activeLab.finalRecommendation}\n\nRoadmap:\n${activeLab.implementationRoadmap.join('\n')}`,
                          activeLab.id,
                        )
                      }
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-500 text-slate-950 text-xs font-semibold hover:brightness-110 cursor-pointer"
                    >
                      <Hammer className="w-3.5 h-3.5" />
                      Convert Idea to Executable Project
                    </button>
                  </div>
                </div>
              </div>

              {/* Solution Directions */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-3">
                  Alternative Solution Directions ({activeLab.solutionDirections.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  {activeLab.solutionDirections.map((dir, i) => (
                    <div
                      key={i}
                      className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2"
                    >
                      <div className="font-semibold text-sm text-white">
                        {dir.title}
                      </div>
                      <p className="text-xs text-slate-400">{dir.summary}</p>
                      <div className="flex flex-wrap gap-1">
                        {dir.stack.map((st) => (
                          <span
                            key={st}
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300"
                          >
                            {st}
                          </span>
                        ))}
                      </div>
                      <div className="text-[11px] text-emerald-300">
                        <strong>Pros:</strong> {dir.pros.join('; ')}
                      </div>
                      <div className="text-[11px] text-rose-300">
                        <strong>Cons:</strong> {dir.cons.join('; ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 8 Role Contributions */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-3">
                  8-Role Collaborative Analysis
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {activeLab.roleContributions.map((rc, i) => (
                    <div
                      key={i}
                      className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2"
                    >
                      <div className="font-mono text-[11px] uppercase text-violet-300 font-semibold">
                        {rc.role}
                      </div>
                      <div className="text-xs font-medium text-white">
                        {rc.stance}
                      </div>
                      <ul className="text-[11px] text-slate-300 space-y-1 list-disc list-inside">
                        {rc.keyPoints.map((kp, k) => (
                          <li key={k}>{kp}</li>
                        ))}
                      </ul>
                      {rc.concernsOrRisks.length > 0 && (
                        <div className="text-[11px] text-amber-300/90">
                          Risks: {rc.concernsOrRisks.join('; ')}
                        </div>
                      )}
                      <div className="text-[11px] text-cyan-300 pt-1 border-t border-slate-800/70">
                        {rc.recommendation}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: SPATIAL GRAPH CANVAS */
        <div className="flex-1 flex min-h-0 relative">
          <div
            className="flex-1 relative overflow-hidden vy-grid-bg bg-[#07090F] select-none"
            onPointerDown={handlePointerDownCanvas}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <div className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-xl border border-slate-800 bg-[#0C1018]/90 px-2 py-1 backdrop-blur">
              <button type="button"
                onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[11px] text-slate-300 px-1.5">
                {Math.round(zoom * 100)}%
              </span>
              <button type="button"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div
              className="absolute inset-0 origin-top-left"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
            >
              <svg className="absolute inset-0 w-[4000px] h-[4000px] pointer-events-none overflow-visible">
                <defs>
                  {Object.entries(EDGE_COLORS).map(([rel, color]) => (
                    <marker
                      key={rel}
                      id={`arrow-${rel}`}
                      markerWidth="8"
                      markerHeight="8"
                      refX="7"
                      refY="4"
                      orient="auto"
                    >
                      <path d="M0,0 L8,4 L0,8 Z" fill={color} />
                    </marker>
                  ))}
                </defs>
                {edges.map((edge) => {
                  const src = nodeMap.get(edge.sourceNodeId);
                  const tgt = nodeMap.get(edge.targetNodeId);
                  if (!src || !tgt) return null;
                  const x1 = src.x + 280;
                  const y1 = src.y + 64;
                  const x2 = tgt.x;
                  const y2 = tgt.y + 64;
                  const cx = (x1 + x2) / 2;
                  const color = EDGE_COLORS[edge.relation] || '#22d3ee';
                  return (
                    <g key={edge.id}>
                      <path
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={color}
                        strokeOpacity="0.65"
                        strokeWidth="2"
                        markerEnd={`url(#arrow-${edge.relation})`}
                      />
                      <text
                        x={cx}
                        y={(y1 + y2) / 2 - 6}
                        textAnchor="middle"
                        fill={color}
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {edge.label || edge.relation}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {nodes.map((node) => {
                const selected = selectedIds.includes(node.id);
                return (
                  <div
                    key={node.id}
                    onPointerDown={(e) => handlePointerDownNode(e, node)}
                    style={{ left: node.x, top: node.y, width: 280 }}
                    className={`absolute rounded-2xl border p-3.5 shadow-xl cursor-grab active:cursor-grabbing ${
                      NODE_COLORS[node.type]
                    } ${
                      selected
                        ? 'ring-2 ring-cyan-400 shadow-[0_0_28px_-6px_rgba(34,211,238,0.45)]'
                        : 'hover:border-slate-500/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span
                        className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-full ${
                          NODE_BADGE[node.type]
                        }`}
                      >
                        {node.type.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="font-display text-xs font-semibold text-white line-clamp-2">
                      {node.title}
                    </div>
                    <p className="text-[11px] text-slate-300/85 mt-1.5 line-clamp-4 whitespace-pre-wrap">
                      {node.content}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="w-72 border-l border-slate-800/80 bg-[#0A0E17] p-4 flex flex-col gap-3 overflow-y-auto shrink-0">
            <textarea
              rows={2}
              value={aiInstruction}
              onChange={(e) => setAiInstruction(e.target.value)}
              placeholder="Optional steering prompt for Expand / Critique / Alternatives..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-2.5 text-xs text-slate-100"
            />
            {selectedIds.length > 1 ? (
              <div className="rounded-xl border border-slate-800 bg-[#0C1018] p-3 space-y-2">
                <div className="text-xs font-semibold text-white">
                  {selectedIds.length} Nodes Selected
                </div>
                <button type="button"
                  onClick={() => void handleDeleteSelected()}
                  className="inline-flex items-center gap-1.5 text-xs text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected
                </button>
              </div>
            ) : primarySelected ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-slate-400">
                    Node Inspector
                  </span>
                  <button type="button"
                    onClick={() => void handleDeleteSelected()}
                    className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <select
                  value={primarySelected.type}
                  onChange={(e) =>
                    void handleSaveNodePatch(primarySelected.id, {
                      type: e.target.value as ThinkSpaceNodeType,
                    })
                  }
                  className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-200"
                >
                  <option value="hypothesis">Hypothesis</option>
                  <option value="evidence">Evidence</option>
                  <option value="question">Question</option>
                  <option value="synthesis">Synthesis</option>
                  <option value="agent_output">Agent Output</option>
                  <option value="note">Note</option>
                </select>
                <input
                  value={primarySelected.title}
                  onChange={(e) =>
                    void handleSaveNodePatch(primarySelected.id, {
                      title: e.target.value,
                    })
                  }
                  className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs font-semibold text-white"
                />
                <textarea
                  rows={8}
                  value={primarySelected.content}
                  onChange={(e) =>
                    void handleSaveNodePatch(primarySelected.id, {
                      content: e.target.value,
                    })
                  }
                  className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-slate-200"
                />
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Select a node to edit or expand with AI.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
