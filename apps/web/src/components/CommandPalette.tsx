import { useEffect, useState } from 'react';
import {
  Activity,
  AppWindow,
  Bot,
  BrainCircuit,
  Bug,
  CalendarClock,
  Cpu,
  Database,
  GitBranch,
  Globe,
  Hammer,
  History,
  Megaphone,
  Network,
  Rocket,
  Search,
  Settings,
} from 'lucide-react';
import type { NavSection } from './BrandLogo';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
}

const COMMANDS: Array<{
  id: NavSection;
  title: string;
  subtitle: string;
  icon: typeof Activity;
}> = [
  { id: 'overview', title: 'System Overview', subtitle: 'Control Center metrics, language stats & telemetry', icon: Activity },
  { id: 'global_intel', title: 'Global Intelligence', subtitle: 'Autonomous problem discovery, evidence feeds & scoring', icon: Globe },
  { id: 'workforce', title: 'Agent Workforce (25)', subtitle: 'Unified modular agents under VYNTHERYX/agents/', icon: Bot },
  { id: 'missions', title: 'Active Missions', subtitle: 'Multi-Agent DAG Orchestrator', icon: Cpu },
  { id: 'library', title: 'Application Library', subtitle: 'Multi-language apps, source viewer & live previews', icon: AppWindow },
  { id: 'ecosystem', title: 'GitHub Ecosystem & PRs', subtitle: 'Gowthamkumar09/VYNTHERYX monorepo, 10-commit tracker & reports/daily', icon: GitBranch },
  { id: 'growth', title: 'Open-Source Growth', subtitle: 'Real GitHub stars, forks, views/clones, campaigns & SVG studio', icon: Megaphone },
  { id: 'automation', title: 'Scheduler & Dead-Letter Queue', subtitle: '06:00 AM IST cron scheduler & job recovery', icon: CalendarClock },
  { id: 'bugs', title: 'Bug & Security Repair', subtitle: 'Defect scanner & isolated self-repair', icon: Bug },
  { id: 'deployment', title: 'Deployment Center', subtitle: 'Render/Vercel/Netlify/Cloudflare adapters & health probes', icon: Rocket },
  { id: 'history', title: 'Execution History', subtitle: 'Audit events & engineering reports', icon: History },
  { id: 'cognitive', title: 'Cognitive Console (Diagnostic)', subtitle: 'Internal Cognitive Engine inspection console', icon: BrainCircuit },
  { id: 'thinkspace', title: 'ThinkSpace Lab (Diagnostic)', subtitle: '8-Role Innovation Lab & Spatial Graph', icon: Network },
  { id: 'create_app', title: 'Factory Override', subtitle: 'Manual multi-language build diagnostic', icon: Hammer },
  { id: 'github', title: 'App Repo Control', subtitle: 'Local generated apps commit & layout', icon: GitBranch },
  { id: 'memory', title: 'Memory Vault', subtitle: 'Semantic vector knowledge base', icon: Database },
  { id: 'settings', title: 'Intelligence Settings', subtitle: 'Providers, GitHub PAT & autonomy policies', icon: Settings },
];

export function CommandPalette({
  open,
  onClose,
  onNavigate,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  if (!open) return null;

  const filtered = COMMANDS.filter(
    (c) =>
      c.title.toLowerCase().includes(query.toLowerCase()) ||
      c.subtitle.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 px-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-[#0C111D] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800">
          <Search className="w-4 h-4 text-cyan-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any VYNTHERYX subsystem..."
            className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button type="button"
            onClick={onClose}
            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400"
          >
            ESC
          </button>
        </div>
        <div className="max-h-96 overflow-y-auto p-2 space-y-1">
          {filtered.map((cmd) => {
            const Icon = cmd.icon;
            return (
              <button type="button"
                key={cmd.id}
                onClick={() => {
                  onNavigate(cmd.id);
                  onClose();
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-slate-800/70 transition cursor-pointer"
              >
                <Icon className="w-4 h-4 text-cyan-400 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-slate-100">
                    {cmd.title}
                  </div>
                  <div className="text-xs text-slate-400">{cmd.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
