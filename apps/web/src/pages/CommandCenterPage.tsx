import type { ExecutionEventDTO, ProviderDTO } from '@vyntheryx/shared';
import {
  Activity,
  AppWindow,
  ArrowUpRight,
  Bot,
  Bug,
  CalendarClock,
  CheckCircle2,
  Cpu,
  FileText,
  Globe,
  Rocket,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { RotatingRing } from '../components/RotatingRing';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import { api, type HealthResponse, type WorkspaceMetricsResponse } from '../lib/api';

interface CommandCenterPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  onNavigate: (s: NavSection) => void;
}

export function CommandCenterPage({
  workspaceId,
  providers,
  onNavigate,
}: CommandCenterPageProps) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [metricsData, setMetricsData] =
    useState<WorkspaceMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setLocked(false);
    api.health()
      .then((h) => { if (mounted) setHealth(h); })
      .catch((err) => {
        // Health unknown is shown as such; log why instead of hiding it.
        console.warn('health check failed', err);
        if (mounted) setHealth(null);
      });
    api.getWorkspaceMetrics(workspaceId)
      .then((m) => { if (mounted) setMetricsData(m); })
      .catch(() => { if (mounted) setLocked(true); })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [workspaceId, providers.length]);

  const m = metricsData?.metrics;
  const sched = metricsData?.schedule;
  const hasProvider =
    providers.length > 0 || Boolean(health?.hasConfiguredProvider);
  const persisted = metricsData?.persisted;
  const liveCountersEmpty =
    !loading && !locked && m != null &&
    (m.totalApplications ?? 0) === 0 && (m.completedRuns ?? 0) === 0 &&
    (m.discoveredProblems ?? 0) === 0;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <section className="vy-hero p-6 sm:p-10">
        <div className="relative z-10 flex flex-col-reverse items-start gap-8 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3 text-[11px] font-mono uppercase tracking-[0.25em] text-slate-300">
              <span className="vy-asterisk" aria-hidden="true">✳</span>
              Autonomous Intelligence · Infinite Engineering
            </div>
            <h1 className="vy-hero-title font-display text-white mt-4">
              VYNTHERYX
              <span className="block vy-mint">25 Agents.</span>
              <span className="block">One Org.</span>
            </h1>
            <p className="text-sm text-slate-300 mt-4 max-w-xl leading-relaxed">
              {metricsData?.workspace.name || 'VYNTHERYX Control Center'}
              {metricsData?.workspace.description
                ? ` — ${metricsData.workspace.description}`
                : ' — agents plan, debate, patch and verify. Fake-done is blocked; only tested code ships.'}
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-6">
              <button type="button" onClick={() => onNavigate('missions')} className="vy-pill-cta">
                Launch a mission <ArrowUpRight className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => onNavigate('workforce')} className="vy-pill-ghost">
                Meet the workforce
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-6">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-white/20 text-xs bg-black/40">
                <span className="text-slate-400 font-mono">API</span>
                <StatusBadge status={health?.status === 'ok' ? 'ready' : 'error'} size="xs" />
              </div>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-white/20 text-xs bg-black/40">
                <Wrench className="w-3.5 h-3.5 text-emerald-300" />
                <span className="font-mono text-slate-100">
                  {health?.toolsCount ?? 6} Tools · {m?.agents ?? 25} Agents
                </span>
              </div>
            </div>
          </div>
          <RotatingRing />
        </div>
      </section>

      {!hasProvider && health != null && (
        <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
      )}

      {liveCountersEmpty && persisted && (
        <div className="rounded-2xl border border-slate-700/80 bg-[#0C1018] px-4 py-3 text-xs text-slate-300">
          Live counters reset when the free host restarts — zeros above mean
          “reset”, not “nothing happened”. Persisted history committed in the
          repo: {persisted.dailyReportDays} daily report day(s)
          {persisted.latestDailyReportDate
            ? ` (latest ${persisted.latestDailyReportDate})`
            : ''}
          , {persisted.applicationsOnDisk} applications on disk,{' '}
          {persisted.generatedReposPublished} generated repos published,{' '}
          {persisted.mlAttemptsLogged} ML patch attempts logged.
        </div>
      )}

      {/* Primary Engineering Telemetry Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        {[
          {
            label: 'Total Applications',
            value: (m?.totalApplications ?? 0) || (persisted?.applicationsOnDisk ?? 0),
            sub:
              (m?.totalApplications ?? 0) > 0
                ? `${m?.successfulBuilds ?? 0} successful builds`
                : 'applications committed in repo',
            icon: AppWindow,
            accent: 'text-cyan-400',
          },
          {
            label: 'Active Missions',
            value: m?.activeMissions ?? 0,
            sub:
              (m?.activeMissions ?? 0) > 0 || (m?.completedRuns ?? 0) > 0
                ? `${m?.runningAgents ?? 0} running agents · ${m?.completedRuns ?? 0} done`
                : `${persisted?.dailyReportDays ?? 0} daily report days in repo · missions rehydrate from GitHub [Mission] issues`,
            icon: Cpu,
            accent: 'text-violet-400',
          },
          {
            label: 'Bug Intelligence',
            value: (m?.detectedBugs ?? 0) || (persisted?.mlAttemptsLogged ?? 0),
            sub: (m?.detectedBugs ?? 0) > 0 ? `${m?.resolvedBugs ?? 0} resolved & verified` : `${persisted?.mlAttemptsLogged ?? 0} ML patch attempts logged (repo)`,
            icon: Bug,
            accent: 'text-amber-400',
          },
          {
            label: 'Discovered Problems',
            value:
              (m?.discoveredProblems ?? 0) ||
              (persisted?.totalIssuesDiscovered ?? 0),
            sub: (m?.discoveredProblems ?? 0) > 0 ? `${m?.verifiedOpportunities ?? 0} verified opportunities` : `issues discovered in reports/daily (${persisted?.dailyReportDays ?? 0} days committed)`,
            icon: Globe,
            accent: 'text-emerald-400',
          },
          {
            label: 'Deployed / Live Previews',
            value: (m?.deployedApplications ?? 0) || (persisted?.generatedReposPublished ?? 0),
            sub: (m?.deployedApplications ?? 0) > 0 ? `${m?.openPullRequests ?? 0} open PRs` : `${persisted?.generatedReposPublished ?? 0} generated repos published (repo)`,
            icon: Rocket,
            accent: 'text-cyan-400',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-800/90 bg-[#0C1018] p-4 hover:border-slate-700/80 transition"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">
                  {card.label}
                </span>
                <Icon className={`w-4 h-4 ${card.accent}`} />
              </div>
              <div className="font-display text-2xl sm:text-3xl font-bold text-white mt-2">
                {loading || locked ? '—' : card.value.toLocaleString()}
              </div>
              <div className="text-[11px] font-mono text-slate-500 mt-1">
                {locked ? 'Locked — unlock operator token' : card.sub}
              </div>
            </div>
          );
        })}
      </div>

      {/* Next Scheduled 06:00 AM IST Execution + Quick Launch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/10 via-[#0C1018] to-[#0C1018] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-300">
                <CalendarClock className="w-4 h-4" />
                Daily Autonomous Operations
              </span>
              <StatusBadge
                status={sched?.enabled ? 'ready' : 'cancelled'}
                size="xs"
              />
            </div>
            <div className="font-display text-lg font-bold text-white">
              Next Run: {sched?.nextExecutionIst || '06:00 IST (Asia/Kolkata)'}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Current IST: <span className="font-mono text-slate-200">{sched?.currentIstTime || '—'}</span>. GitHub Actions runs the daily engine at 06:00 IST; this host only displays status, so no browser tab needs to stay open.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button"
              onClick={() => onNavigate('automation')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500/20 border border-cyan-500/35 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
            >
              Open Automation Center
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
            <button type="button"
              onClick={() => onNavigate('global_intel')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              Inspect Global Intelligence
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {[
            {
              id: 'global_intel' as NavSection,
              title: 'Global Problem Discovery',
              desc: 'Monitors GitHub, HN, ArXiv & Dev.to continuously; scores and routes solutions automatically.',
              badge: locked ? 'Locked' : `${m?.discoveredProblems ?? 0} problems`,
            },
            {
              id: 'ecosystem' as NavSection,
              title: 'Unified GitHub Monorepo',
              desc: 'Gowthamkumar09/VYNTHERYX, automated issues/PRs, daily 10-commit engine & reports/daily.',
              badge: locked ? 'Locked' : `${m?.openPullRequests ?? 0} PRs`,
            },
            {
              id: 'workforce' as NavSection,
              title: '25-Agent Unified Workforce',
              desc: 'Specialist engineering agents modularized inside VYNTHERYX/agents/ covering C, C++, Python, Java & Node.',
              badge: `${m?.agents ?? 25} active`,
            },
            {
              id: 'growth' as NavSection,
              title: 'Open-Source Growth & Analytics',
              desc: 'Live GitHub stars, forks, views/clones analytics, SEO & grounded technical releases.',
              badge: 'Gowthamkumar09/VYNTHERYX',
            },
          ].map((tile) => (
            <button type="button"
              key={tile.id}
              onClick={() => onNavigate(tile.id)}
              className="group min-w-0 overflow-hidden text-left rounded-2xl border border-slate-800 bg-[#0C1018] p-5 hover:border-cyan-500/40 transition cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="max-w-[85%] truncate font-mono text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-cyan-300">
                  {tile.badge}
                </span>
                <ArrowUpRight className="w-4 h-4 shrink-0 text-slate-500 group-hover:text-cyan-300 transition" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold leading-snug text-white break-words">
                  {tile.title}
                </h3>
                <p className="text-xs leading-relaxed text-slate-400 mt-1 break-words">{tile.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Recent Engineering Reports & Live Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-2xl border border-slate-800/90 bg-[#0C1018] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-violet-400" />
              <h2 className="font-display text-sm font-semibold text-white">
                Recent Engineering Reports
              </h2>
            </div>
            <button type="button"
              onClick={() => onNavigate('history')}
              className="text-[11px] font-mono text-cyan-400 hover:underline cursor-pointer"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-slate-800/60 max-h-72 overflow-y-auto">
            {(metricsData?.reports ?? []).length === 0 &&
            (persisted?.dailyReports ?? []).length > 0 ? (
              persisted!.dailyReports.slice(0, 10).map((rep) => (
                <div key={rep.date} className="p-3.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={`https://github.com/Gowthamkumar09/VYNTHERYX/blob/main/${rep.path}`}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      className="font-semibold text-slate-100 truncate hover:text-cyan-300"
                    >
                      Daily engineering report {rep.date}
                    </a>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {rep.path} · {rep.runs} run(s) · {rep.issuesDiscovered}{' '}
                    issues discovered · {rep.commitsVerified} commits verified
                    {rep.sweepTotal
                      ? ` · sweep ${rep.sweepClean}/${rep.sweepTotal} clean`
                      : ''}{' '}
                    · persisted (live DB rows reset on restart)
                  </div>
                </div>
              ))
            ) : (metricsData?.reports ?? []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No daily or audit reports generated yet.
              </div>
            ) : (
              metricsData!.reports.map((rep) => (
                <div key={rep.id} className="p-3.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100 truncate">
                      {rep.title}
                    </span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {rep.reportType} · {new Date(rep.createdAt).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-800/90 bg-[#0C1018] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-white">
                Latest Persisted Activity Stream
              </h2>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              Live telemetry
            </span>
          </div>
          <div className="divide-y divide-slate-800/60 max-h-72 overflow-y-auto">
            {(metricsData?.events ?? []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                {persisted
                  ? `Live activity resets on host restart. Persisted history: ${persisted.applicationsOnDisk} applications, ${persisted.generatedReposPublished} generated repos published, ${persisted.mlAttemptsLogged} ML patch attempts logged, ${persisted.totalTestsPassed} tests passed / ${persisted.totalTestsFailed} failed in reports/daily, ${persisted.sweepRuns} all-25 sweep run(s) recorded (${persisted.sweepSource}).`
                  : 'No activity events recorded yet.'}
              </div>
            ) : (
              metricsData!.events.map((ev: ExecutionEventDTO) => (
                <div
                  key={ev.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-900/40"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-slate-800 text-cyan-300 shrink-0">
                      {ev.sourceType}
                    </span>
                    <span className="font-mono text-slate-200 truncate">
                      {ev.eventType}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">
                    {new Date(ev.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
