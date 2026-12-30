import { useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Circle,
  Clock3,
  Loader2,
  OctagonX,
  Target,
  XCircle,
} from 'lucide-react';

/**
 * Live agent workflow chart (n8n-style): dark dotted canvas, neon node
 * cards with in/out ports, and curved connectors between them.
 *
 * This is a pure view over real state — node status comes from the
 * orchestration run (SSE + polling) or the Mission Control queue
 * (10s polling), so a running agent glows/pulses, its outgoing
 * connector animates, and completed stages turn mint as work lands.
 * Nothing here invents progress: queued stays amber-queued until the
 * engine actually moves it.
 */

export type WorkflowNodeStatus =
  | 'pending'
  | 'blocked'
  | 'planned'
  | 'queued'
  | 'approved'
  | 'running'
  | 'planning'
  | 'synthesizing'
  | 'completed'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export interface WorkflowNode {
  id: string;
  title: string;
  /** Agent / owner label shown under the title. */
  subtitle: string;
  status: WorkflowNodeStatus;
  /** Small mono chip, e.g. task key or stage number. */
  badge?: string;
  /** Detail shown when the node is clicked. */
  detail?: string;
  /** Ids of nodes that must finish before this one (connector sources). */
  dependsOn: string[];
  kind?: 'goal' | 'agent' | 'ship';
}

const STATUS_STYLE: Record<
  string,
  { color: string; label: string }
> = {
  completed: { color: '#00e5a0', label: 'done' },
  done: { color: '#00e5a0', label: 'done' },
  running: { color: '#22d3ee', label: 'running' },
  planning: { color: '#22d3ee', label: 'planning' },
  synthesizing: { color: '#22d3ee', label: 'synthesizing' },
  queued: { color: '#fbbf24', label: 'queued' },
  approved: { color: '#fbbf24', label: 'approved' },
  planned: { color: '#a78bfa', label: 'planned' },
  pending: { color: '#64748b', label: 'waiting' },
  blocked: { color: '#64748b', label: 'blocked' },
  failed: { color: '#fb7185', label: 'failed' },
  cancelled: { color: '#94a3b8', label: 'cancelled' },
  rejected: { color: '#94a3b8', label: 'rejected' },
};

const NODE_W = 218;
const NODE_H = 92;
const COL_GAP = 72;
const ROW_GAP = 34;
const PAD = 28;

function statusIcon(status: WorkflowNodeStatus, color: string) {
  const cls = 'w-4 h-4 shrink-0';
  if (status === 'completed' || status === 'done')
    return <CheckCircle2 className={cls} style={{ color }} />;
  if (status === 'running' || status === 'planning' || status === 'synthesizing')
    return <Loader2 className={`${cls} animate-spin`} style={{ color }} />;
  if (status === 'failed') return <XCircle className={cls} style={{ color }} />;
  if (status === 'cancelled' || status === 'rejected')
    return <OctagonX className={cls} style={{ color }} />;
  if (status === 'queued' || status === 'approved' || status === 'planned')
    return <Clock3 className={cls} style={{ color }} />;
  return <Circle className={cls} style={{ color }} />;
}

export function WorkflowChart({
  title,
  nodes,
  live,
}: {
  title: string;
  nodes: WorkflowNode[];
  /** True while the underlying run/queue is actively updating. */
  live: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const layout = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const depth = new Map<string, number>();
    const depthOf = (id: string, seen: Set<string>): number => {
      if (depth.has(id)) return depth.get(id) ?? 0;
      if (seen.has(id)) return 0; // cycle guard: never loop forever
      seen.add(id);
      const node = byId.get(id);
      const deps = (node?.dependsOn ?? []).filter((d) => byId.has(d));
      const d =
        deps.length === 0
          ? 0
          : Math.max(...deps.map((dep) => depthOf(dep, seen))) + 1;
      depth.set(id, d);
      return d;
    };
    for (const n of nodes) depthOf(n.id, new Set());

    const columns = new Map<number, WorkflowNode[]>();
    for (const n of nodes) {
      const d = depth.get(n.id) ?? 0;
      columns.set(d, [...(columns.get(d) ?? []), n]);
    }
    const maxRows = Math.max(1, ...[...columns.values()].map((c) => c.length));
    const maxDepth = Math.max(0, ...columns.keys());
    const height = PAD * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP;
    const width = PAD * 2 + (maxDepth + 1) * NODE_W + maxDepth * COL_GAP;

    const pos = new Map<string, { x: number; y: number }>();
    for (const [d, col] of columns) {
      const colHeight = col.length * NODE_H + (col.length - 1) * ROW_GAP;
      const startY = (height - colHeight) / 2;
      col.forEach((n, i) => {
        pos.set(n.id, {
          x: PAD + d * (NODE_W + COL_GAP),
          y: startY + i * (NODE_H + ROW_GAP),
        });
      });
    }
    return { pos, width, height };
  }, [nodes]);

  if (nodes.length === 0) return null;

  const doneCount = nodes.filter(
    (n) => n.status === 'completed' || n.status === 'done',
  ).length;
  const runningCount = nodes.filter(
    (n) =>
      n.status === 'running' ||
      n.status === 'planning' ||
      n.status === 'synthesizing',
  ).length;
  const selected = nodes.find((n) => n.id === selectedId) ?? null;

  return (
    <div
      className="rounded-2xl border overflow-hidden"
      style={{ borderColor: 'rgba(148,163,184,.22)', background: '#05070d' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={live ? 'vy-live-dot' : ''}
            style={{
              width: 9,
              height: 9,
              borderRadius: 9999,
              background: live ? '#00e5a0' : '#475569',
              boxShadow: live ? '0 0 12px #00e5a0' : 'none',
              flex: 'none',
            }}
          />
          <span className="text-sm font-semibold text-white truncate">
            {title}
          </span>
          <span className="font-mono text-[10px] text-slate-400">
            {live ? 'LIVE' : 'snapshot'} · {doneCount}/{nodes.length} done
            {runningCount > 0 ? ` · ${runningCount} running` : ''}
          </span>
        </div>
        <div className="hidden sm:flex items-center gap-3 font-mono text-[10px] text-slate-400">
          <span style={{ color: '#00e5a0' }}>● done</span>
          <span style={{ color: '#22d3ee' }}>● running</span>
          <span style={{ color: '#fbbf24' }}>● queued</span>
          <span style={{ color: '#64748b' }}>● waiting</span>
          <span style={{ color: '#fb7185' }}>● failed</span>
        </div>
      </div>

      {/* progress rail */}
      <div style={{ height: 3, background: 'rgba(148,163,184,.15)' }}>
        <div
          style={{
            height: '100%',
            width: `${Math.round((doneCount / nodes.length) * 100)}%`,
            background: 'linear-gradient(90deg,#00e5a0,#22d3ee)',
            boxShadow: '0 0 10px rgba(0,229,160,.7)',
            transition: 'width .6s ease',
          }}
        />
      </div>

      <div className="overflow-x-auto">
        <div
          className="relative vy-flow-canvas"
          style={{ width: layout.width, height: layout.height, minWidth: '100%' }}
        >
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0"
            aria-hidden
          >
            {nodes.flatMap((node) =>
              node.dependsOn
                .filter((dep) => layout.pos.has(dep))
                .map((dep) => {
                  const from = layout.pos.get(dep) ?? { x: 0, y: 0 };
                  const to = layout.pos.get(node.id) ?? { x: 0, y: 0 };
                  const x1 = from.x + NODE_W;
                  const y1 = from.y + NODE_H / 2;
                  const x2 = to.x;
                  const y2 = to.y + NODE_H / 2;
                  const bend = Math.max(36, (x2 - x1) / 2);
                  const source = nodes.find((n) => n.id === dep);
                  const flowing =
                    source?.status === 'running' ||
                    source?.status === 'planning' ||
                    source?.status === 'synthesizing' ||
                    node.status === 'running';
                  const done =
                    source?.status === 'completed' || source?.status === 'done';
                  const stroke = flowing
                    ? '#22d3ee'
                    : done
                      ? '#00e5a0'
                      : 'rgba(148,163,184,.4)';
                  return (
                    <path
                      key={`${dep}->${node.id}`}
                      d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={flowing || done ? 2.2 : 1.6}
                      strokeDasharray={flowing ? '7 6' : undefined}
                      className={flowing ? 'vy-flow-line' : undefined}
                      style={
                        flowing || done
                          ? { filter: `drop-shadow(0 0 5px ${stroke})` }
                          : undefined
                      }
                    />
                  );
                }),
            )}
          </svg>

          {nodes.map((node) => {
            const p = layout.pos.get(node.id) ?? { x: PAD, y: PAD };
            const style = STATUS_STYLE[node.status] ?? STATUS_STYLE.pending;
            const isRunning =
              node.status === 'running' ||
              node.status === 'planning' ||
              node.status === 'synthesizing';
            const isSelected = selectedId === node.id;
            return (
              <button
                type="button"
                key={node.id}
                onClick={() => setSelectedId(isSelected ? null : node.id)}
                className="absolute text-left cursor-pointer"
                style={{
                  left: p.x,
                  top: p.y,
                  width: NODE_W,
                  height: NODE_H,
                  borderRadius: 16,
                  padding: '10px 12px',
                  background:
                    'linear-gradient(160deg, rgba(17,24,39,.97), rgba(5,8,15,.97))',
                  border: `1.5px solid ${isSelected ? '#ffffff' : style.color}`,
                  boxShadow: isRunning
                    ? `0 0 22px ${style.color}66, inset 0 0 18px ${style.color}22`
                    : `0 0 12px ${style.color}33`,
                  color: '#f1f5f9',
                }}
                aria-label={`${node.title} — ${style.label}`}
              >
                {/* n8n-style ports */}
                <span
                  aria-hidden
                  style={{
                    position: 'absolute',
                    left: -6,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 11,
                    height: 11,
                    borderRadius: 9999,
                    background: '#05070d',
                    border: `2px solid ${style.color}`,
                  }}
                />
                <span
                  aria-hidden
                  style={{
                    position: 'absolute',
                    right: -6,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 11,
                    height: 11,
                    borderRadius: 9999,
                    background: style.color,
                    border: '2px solid #05070d',
                    boxShadow: `0 0 8px ${style.color}`,
                  }}
                />
                <span className="flex items-start gap-2">
                  {node.kind === 'goal' ? (
                    <Target
                      className="w-4 h-4 shrink-0"
                      style={{ color: style.color }}
                    />
                  ) : (
                    statusIcon(node.status, style.color)
                  )}
                  <span
                    className="text-[12px] font-semibold leading-snug"
                    style={{
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {node.title}
                  </span>
                </span>
                <span className="flex items-center justify-between gap-2 mt-2">
                  <span
                    className="inline-flex items-center gap-1 text-[10px] truncate"
                    style={{ color: '#94a3b8' }}
                  >
                    <Bot className="w-3 h-3 shrink-0" />
                    {node.subtitle}
                  </span>
                  <span
                    className="font-mono text-[9px] px-1.5 py-0.5 rounded-full shrink-0"
                    style={{
                      color: style.color,
                      border: `1px solid ${style.color}66`,
                      background: `${style.color}14`,
                    }}
                  >
                    {node.badge ? `${node.badge} · ` : ''}
                    {style.label}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {selected && (
        <div className="px-4 py-3 border-t border-slate-800/80 text-xs text-slate-300">
          <span className="font-semibold text-white">{selected.title}</span>
          <span className="text-slate-400"> · {selected.subtitle} · </span>
          <span
            className="font-mono"
            style={{
              color: (STATUS_STYLE[selected.status] ?? STATUS_STYLE.pending)
                .color,
            }}
          >
            {(STATUS_STYLE[selected.status] ?? STATUS_STYLE.pending).label}
          </span>
          {selected.detail && (
            <p className="mt-1 text-slate-400 leading-relaxed">
              {selected.detail}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
