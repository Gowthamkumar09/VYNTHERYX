import type { WorkspaceDTO } from '@vyntheryx/shared';
import {
  Activity,
  AppWindow,
  Bot,
  BrainCircuit,
  Bug,
  CalendarClock,
  ChevronDown,
  Command,
  Cpu,
  Database,
  GitBranch,
  Globe,
  Hammer,
  History,
  Megaphone,
  Network,
  Plus,
  Rocket,
  Settings,
  Target,
  X,
} from 'lucide-react';
import { type NavSection, VyntheryxLogo } from './BrandLogo';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (s: NavSection) => void;
  workspaces: WorkspaceDTO[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: () => void;
  hasProvider: boolean;
  /** 'unknown' until public health responds — avoids a false 'Provider Unset'. */
  providerStatus?: 'ready' | 'unset' | 'unknown';
  onOpenCommandPalette: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_GROUPS: Array<{
  group: string;
  items: Array<{
    id: NavSection;
    label: string;
    icon: typeof Activity;
  }>;
}> = [
  {
    group: 'Autonomous Intelligence',
    items: [
      { id: 'overview', label: 'System Overview', icon: Activity },
      { id: 'global_intel', label: 'Global Intelligence', icon: Globe },
    ],
  },
  {
    group: 'Engineering Org',
    items: [
      { id: 'workforce', label: 'Agent Workforce (25)', icon: Bot },
      { id: 'missions', label: 'Active Missions', icon: Cpu },
      { id: 'mission_control', label: 'Mission Control', icon: Target },
      { id: 'observability', label: 'Observability', icon: Activity },
      { id: 'library', label: 'Application Library', icon: AppWindow },
    ],
  },
  {
    group: 'GitHub & Growth',
    items: [
      { id: 'ecosystem', label: 'GitHub Ecosystem', icon: GitBranch },
      { id: 'issue_scout', label: 'Issue Scout', icon: Target },
      { id: 'growth', label: 'Open-Source Growth', icon: Megaphone },
      { id: 'github', label: 'App Repo Control', icon: GitBranch },
    ],
  },
  {
    group: 'Infrastructure & Ops',
    items: [
      { id: 'automation', label: 'Scheduler & Queue', icon: CalendarClock },
      { id: 'deployment', label: 'Deployment Center', icon: Rocket },
      { id: 'bugs', label: 'Bug & Security Repair', icon: Bug },
      { id: 'history', label: 'Execution History', icon: History },
    ],
  },
  {
    group: 'Diagnostics & System',
    items: [
      { id: 'cognitive', label: 'Cognitive Console', icon: BrainCircuit },
      { id: 'thinkspace', label: 'ThinkSpace Lab', icon: Network },
      { id: 'create_app', label: 'Factory Override', icon: Hammer },
      { id: 'memory', label: 'Memory Vault', icon: Database },
      { id: 'settings', label: 'Intelligence Settings', icon: Settings },
    ],
  },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  hasProvider,
  providerStatus,
  onOpenCommandPalette,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const content = (
    <div className="flex flex-col h-full w-64 bg-[#0A0E17] border-r border-slate-800/80 select-none">
      <div className="relative h-14 px-4 flex items-center justify-center border-b border-slate-800/80 shrink-0">
        <VyntheryxLogo size={36} />
        <button type="button"
          onClick={onCloseMobile}
          className="lg:hidden absolute right-3 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-slate-800/70 shrink-0">
        <div className="flex items-center justify-between mb-1 px-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
            Workspace
          </span>
          <button type="button"
            onClick={onCreateWorkspace}
            className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-400 hover:text-cyan-300 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            New
          </button>
        </div>
        <div className="relative">
          <select
            value={activeWorkspaceId}
            onChange={(e) => onSelectWorkspace(e.target.value)}
            className="w-full appearance-none rounded-lg bg-[#111827] border border-slate-700/70 px-3 py-1.5 pr-8 text-xs font-medium text-slate-100 focus:outline-none focus:border-cyan-500/60 cursor-pointer"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {NAV_GROUPS.map((grp) => (
          <div key={grp.group}>
            <div className="px-2.5 mb-1 text-[10px] font-mono uppercase tracking-wider text-slate-500">
              {grp.group}
            </div>
            <div className="space-y-0.5">
              {grp.items.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button type="button"
                    key={item.id}
                    onClick={() => {
                      onSelectSection(item.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition cursor-pointer ${
                      active
                        ? 'bg-gradient-to-r from-cyan-500/15 via-indigo-500/10 to-transparent border border-cyan-500/30 text-white'
                        : 'border border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/40'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-cyan-400' : 'text-slate-500'
                      }`}
                    />
                    <span className="text-xs font-medium truncate flex-1">
                      {item.label}
                    </span>
                    {item.id === 'settings' && !hasProvider && (
                      <span
                        className="h-2 w-2 rounded-full bg-amber-400 shrink-0"
                        title="No AI provider configured"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-800/80 space-y-2 shrink-0">
        <button type="button"
          onClick={onOpenCommandPalette}
          className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-800 text-xs text-slate-400 hover:text-slate-200 hover:border-slate-700 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Command className="w-3.5 h-3.5 text-cyan-400" />
            Quick Jump
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
            Ctrl K
          </kbd>
        </button>
        <div className="flex items-center justify-between px-1 text-[10px] font-mono text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                hasProvider ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {providerStatus === 'unknown'
              ? 'Checking provider…'
              : hasProvider
                ? 'Gateway Ready'
                : 'Provider Unset'}
          </span>
          <span>06:00 IST</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-10">{content}</div>
        </div>
      )}
    </>
  );
}
