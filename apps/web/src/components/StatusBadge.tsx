export function StatusBadge({
  status,
  size = 'sm',
}: {
  status: string;
  size?: 'xs' | 'sm';
}) {
  const s = status.toLowerCase();
  let classes =
    'bg-slate-800/80 text-slate-300 border-slate-700/70';

  if (s === 'completed' || s === 'ok' || s === 'ready' || s === 'connected' || s === 'passed' || s === 'deployed' || s === 'active') {
    classes =
      'bg-emerald-500/12 text-emerald-300 border-emerald-500/30';
  } else if (
    s === 'running' ||
    s === 'planning' ||
    s === 'synthesizing' ||
    s === 'in_progress'
  ) {
    classes =
      'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';
  } else if (s === 'failed' || s === 'error' || s === 'dead_letter') {
    classes = 'bg-rose-500/15 text-rose-300 border-rose-500/35';
  } else if (s === 'cancelled' || s === 'blocked' || s === 'archived') {
    classes = 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }

  const sizeCls =
    size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-mono uppercase tracking-wider ${sizeCls} ${classes}`}
    >
      {(s === 'running' || s === 'planning' || s === 'synthesizing') && (
        <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
      )}
      {status}
    </span>
  );
}
