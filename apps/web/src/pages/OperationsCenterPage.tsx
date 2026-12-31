import type {
  BugReportDTO,
  EngineeringReportDTO,
  ExecutionEventDTO,
  GeneratedApplicationDTO,
  JobQueueItemDTO,
  ProviderDTO,
} from '@vyntheryx/shared';
import {
  Activity,
  Bug,
  CalendarClock,
  CheckCircle2,
  FileText,
  FolderTree,
  GitBranch,
  GitCommit,
  History,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { MarkdownView } from '../components/MarkdownView';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import {
  api,
  type GithubStatusResponse,
  type WorkspaceMetricsResponse,
} from '../lib/api';

interface OperationsCenterPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  view: 'automation' | 'bugs' | 'github' | 'history';
  onNavigate: (s: NavSection) => void;
}

export function OperationsCenterPage({
  workspaceId,
  providers,
  view,
  onNavigate,
}: OperationsCenterPageProps) {
  const [schedule, setSchedule] = useState<
    WorkspaceMetricsResponse['schedule'] | null
  >(null);
  const [reports, setReports] = useState<EngineeringReportDTO[]>([]);
  const [bugs, setBugs] = useState<BugReportDTO[]>([]);
  const [apps, setApps] = useState<GeneratedApplicationDTO[]>([]);
  const [ghStatus, setGhStatus] = useState<GithubStatusResponse | null>(null);
  const [events, setEvents] = useState<ExecutionEventDTO[]>([]);
  const [bugSummary, setBugSummary] = useState<{
    total: number; open: number; resolved: number;
    persistedFailureLessons: number; note: string;
  } | null>(null);
  const [schedulerHistoryNote, setSchedulerHistoryNote] = useState<string>('');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [providerUsage, setProviderUsage] = useState<{
    requests: number;
    failures: number;
    rateLimits: number;
    tokensIn: number;
    tokensOut: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
  } | null>(null);
  const [triggering, setTriggering] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] =
    useState<EngineeringReportDTO | null>(null);

  const loadData = async () => {
    const [schedRes, bugRes, bugSummaryRes, appRes, ghRes, metricsRes, usageRes] = await Promise.all([
      api.getSchedulerOverview(workspaceId),
      // Bug titles/evidence + GitHub status are operator-only; a public
      // 401 must not blank the whole page — counts come from summary.
      api.listBugs(workspaceId).catch(() => ({ bugs: [] })),
      api.getBugSummary(workspaceId).catch(() => ({ summary: null })),
      api.listApplications(workspaceId).catch(() => ({ applications: [] })),
      api.getGithubStatus(workspaceId).catch(() => ({ status: null })),
      api.getWorkspaceMetrics(workspaceId),
      api.getProviderUsage().catch(() => ({ usage: null })),
    ]);
    setSchedule(schedRes.overview);
    setReports(schedRes.reports);
    if (schedRes.reports.length > 0 && !selectedReport) {
      setSelectedReport(schedRes.reports[0]);
    }
    setBugs(bugRes.bugs);
    setBugSummary(bugSummaryRes.summary);
    setSchedulerHistoryNote(
      schedRes.history?.repo
        ? `${schedRes.history.repo.note} Persisted report days: ${schedRes.history.repo.persistedReportDays}; duplicate crons: ${schedRes.history.repo.duplicateCrons.length}.`
        : '',
    );
    setApps(appRes.applications);
    setGhStatus(ghRes.status as GithubStatusResponse | null);
    setEvents(metricsRes.events);
    setProviderUsage(usageRes.usage);
  };

  useEffect(() => {
    setSelectedReport(null);
    void loadData();
  }, [workspaceId, view]);

  const handleTriggerScheduler = async () => {
    setTriggering(true);
    setErrorMsg(null);
    setBanner(null);
    try {
      const { run } = await api.triggerSchedulerNow(workspaceId);
      await loadData();
      setBanner(run.summary || `Scheduler run status: ${run.status}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTriggering(false);
    }
  };

  const handleScanAll = async () => {
    setBusyId('scan_all');
    setBanner(null);
    let totalNew = 0;
    try {
      for (const app of apps) {
        const { scan } = await api.scanApplication(app.id);
        totalNew += scan.bugsDetected.length;
      }
      await loadData();
      setBanner(`Scanned ${apps.length} application(s); detected ${totalNew} defect(s).`);
    } finally {
      setBusyId(null);
    }
  };

  const handleRepairBug = async (bugId: string) => {
    setBusyId(bugId);
    setErrorMsg(null);
    setBanner(null);
    try {
      const { bug } = await api.repairBug(bugId);
      await loadData();
      setBanner(`Bug "${bug.title}" status: ${bug.status}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleInitGit = async () => {
    setBusyId('git_init');
    await api.initGithubLocal();
    await loadData();
    setBusyId(null);
  };

  const handleCommitApp = async (appId: string, pushRemote: boolean) => {
    setBusyId(appId);
    setErrorMsg(null);
    setBanner(null);
    try {
      const { result } = await api.commitApplicationToGithub(
        appId,
        workspaceId,
        pushRemote,
      );
      await loadData();
      setBanner(result.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {providers.length === 0 && (
        <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
      )}

      {(errorMsg || banner) && (
        <div
          className={`rounded-xl border p-3.5 text-xs flex items-center gap-2 ${
            errorMsg
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg || banner}</span>
        </div>
      )}

      {/* ── AUTOMATION CENTER (06:00 AM IST) ── */}
      {view === 'automation' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Daily Autonomous Operations Scheduler
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Executes autonomously every day at 06:00 AM IST (Asia/Kolkata) with SQLite locking, duplicate prevention, and persisted engineering reports.
              </p>
            </div>
            <button type="button"
              disabled={triggering}
              onClick={() => void handleTriggerScheduler()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-slate-950 text-xs font-semibold hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {triggering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {triggering ? 'Executing Daily Mission...' : 'Run Daily Mission Now'}
            </button>
          </div>

          {schedule && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                <div className="text-xs text-slate-400">Schedule Timezone</div>
                <div className="font-display text-lg font-bold text-white mt-1">
                  {schedule.scheduledTimeIst}
                </div>
                <div className="font-mono text-[11px] text-cyan-300 mt-1">
                  {schedule.timezone} · Now: {schedule.currentIstTime}
                </div>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                <div className="text-xs text-slate-400">Next Execution</div>
                <div className="font-display text-base font-bold text-white mt-1">
                  {schedule.nextExecutionIst}
                </div>
                <div className="mt-1.5">
                  <StatusBadge
                    status={schedule.enabled ? 'ready' : 'cancelled'}
                    size="xs"
                  />
                </div>
              </div>
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
                <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4" />
                  Host Uptime Disclosure
                </div>
                <p className="text-[11px] text-amber-100/80 mt-1 leading-relaxed">
                  {schedule.hostingNotice}
                </p>
              </div>
            </div>
          )}

          {schedulerHistoryNote && (
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3.5 text-xs text-cyan-100">
              {schedulerHistoryNote}
            </div>
          )}

          <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 font-display text-sm font-semibold text-white">
              Scheduled Execution History ({schedule?.runs.length ?? 0})
            </div>
            <div className="divide-y divide-slate-800/70">
              {(schedule?.runs ?? []).length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No scheduled or manual daily missions recorded yet.
                </div>
              ) : (
                schedule!.runs.map((r) => (
                  <div
                    key={r.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={r.status} size="xs" />
                        <span className="font-semibold text-white">
                          {r.jobName}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          [{r.triggerType}] · {r.runDateIst}
                        </span>
                      </div>
                      <div className="text-slate-400">{r.summary || r.error}</div>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(r.startedAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Background Job Queue, Dead-Letter Recovery & AI Provider Telemetry */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 font-display text-sm font-semibold text-white">
                SQLite Job Queue & Dead-Letter Recovery ({(schedule?.jobs ?? []).length})
              </div>
              <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
                {(schedule?.jobs as JobQueueItemDTO[] | undefined)?.length ? (
                  (schedule!.jobs as JobQueueItemDTO[]).map((j) => (
                    <div
                      key={j.id}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={j.status} size="xs" />
                          <span className="font-mono text-white">{j.jobType}</span>
                          <span className="font-mono text-[10px] text-slate-500">
                            attempt {j.attempts}/{j.maxAttempts}
                          </span>
                        </div>
                        {j.error && (
                          <div className="text-[11px] text-rose-300 truncate max-w-md">
                            {j.error}
                          </div>
                        )}
                      </div>
                      {(j.status === 'failed' || j.status === 'dead_letter') && (
                        <button type="button"
                          onClick={async () => {
                            await api.retryQueueJob(j.id);
                            await loadData();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-[11px] font-mono text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                        >
                          Retry Job
                        </button>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Queue idle — jobs enqueue automatically on cron or discovery schedules.
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
              <div className="font-display text-sm font-semibold text-white">
                AI Provider Gateway Telemetry
              </div>
              {providerUsage ? (
                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-2.5">
                    <div className="text-slate-500 text-[10px]">Requests / Fails</div>
                    <div className="text-white font-semibold mt-0.5">
                      {providerUsage.requests} / {providerUsage.failures}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-2.5">
                    <div className="text-slate-500 text-[10px]">Avg Latency</div>
                    <div className="text-cyan-300 font-semibold mt-0.5">
                      {providerUsage.avgLatencyMs} ms
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-2.5">
                    <div className="text-slate-500 text-[10px]">Tokens (In / Out)</div>
                    <div className="text-white font-semibold mt-0.5">
                      {providerUsage.tokensIn.toLocaleString()} / {providerUsage.tokensOut.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-2.5">
                    <div className="text-slate-500 text-[10px]">Estimated cost (USD, model-rate estimate)</div>
                    <div className="text-emerald-300 font-semibold mt-0.5">
                      ${providerUsage.estimatedCostUsd.toFixed(4)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500">
                  No runtime calls recorded in current process yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── BUG INTELLIGENCE & AUTONOMOUS REPAIR ── */}
      {view === 'bugs' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Bug Intelligence & Autonomous Self-Repair
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Detects build, syntax, test, and runtime defects, repairs on isolated branches, runs regression verification, and rolls back unverified patches.
              </p>
            </div>
            <button type="button"
              disabled={busyId === 'scan_all' || apps.length === 0}
              onClick={() => void handleScanAll()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-semibold hover:bg-amber-300 disabled:opacity-40 cursor-pointer"
            >
              {busyId === 'scan_all' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Bug className="w-4 h-4" />
              )}
              Scan All Applications ({apps.length})
            </button>
          </div>

          {bugSummary && (
            <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3.5 text-xs text-cyan-100">
              Public counts: {bugSummary.total} bug record(s), {bugSummary.open} open,{' '}
              {bugSummary.resolved} resolved/verified, {bugSummary.persistedFailureLessons}{' '}
              persisted failure lesson(s). {bugSummary.note}
            </div>
          )}

          {bugs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
              <div className="text-sm font-medium text-white">
                No Bug Details Visible
              </div>
              <p className="text-xs text-slate-500">
                Bug details are operator-only. Unlock operator access, then scan applications to run live checks.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {bugs.map((bug) => (
                <div
                  key={bug.id}
                  className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={bug.status} size="xs" />
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">
                          {bug.severity}
                        </span>
                        <span className="font-semibold text-sm text-white">
                          {bug.title}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 mt-1">
                        App: {bug.applicationName} · Files: {bug.affectedFiles.join(', ')}
                        {bug.repairBranch && ` · Branch: ${bug.repairBranch}`}
                      </div>
                    </div>

                    {bug.status !== 'resolved' && (
                      <button type="button"
                        disabled={busyId === bug.id}
                        onClick={() => void handleRepairBug(bug.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {busyId === bug.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wrench className="w-3.5 h-3.5" />
                        )}
                        Autonomous Repair & Verify
                      </button>
                    )}
                  </div>

                  {bug.rootCause && (
                    <div className="text-xs text-slate-300">
                      <strong className="text-slate-200">Root Cause:</strong>{' '}
                      {bug.rootCause}
                    </div>
                  )}

                  {bug.evidence && (
                    <pre className="text-[11px] font-mono bg-[#06080D] border border-slate-800 rounded-xl p-3 text-amber-200/90 overflow-x-auto max-h-40">
                      {bug.evidence}
                    </pre>
                  )}

                  {bug.verificationLog && (
                    <pre className="text-[11px] font-mono bg-[#06080D] border border-emerald-500/30 rounded-xl p-3 text-emerald-200 overflow-x-auto max-h-40">
                      {bug.verificationLog}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── CENTRAL GITHUB CONTROL (Gowthamkumar09/vyntheryx) ── */}
      {view === 'github' && ghStatus && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Central GitHub Engineering · {ghStatus.configuredOwner}/{ghStatus.configuredRepo}
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Single central monorepo housing applications/, reports/, documentation/, and bug-reports/.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!ghStatus.localGitInitialized && (
                <button type="button"
                  onClick={() => void handleInitGit()}
                  className="px-3.5 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Initialize Local Git
                </button>
              )}
              <button type="button"
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2">
              <div className="text-xs text-slate-400 flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-cyan-400" />
                Local Git State
              </div>
              <div className="text-sm font-semibold text-white">
                {ghStatus.localGitInitialized
                  ? `Initialized (branch: ${ghStatus.currentBranch || 'main'})`
                  : 'Not Initialized'}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                {ghStatus.localCommits.length} recent commit(s)
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2">
              <div className="text-xs text-slate-400 flex items-center gap-1.5">
                <FolderTree className="w-4 h-4 text-violet-400" />
                Central Monorepo Layout
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                {Object.entries(ghStatus.structureReady).map(([k, ok]) => (
                  <span
                    key={k}
                    className={`px-2 py-0.5 rounded ${
                      ok
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {k.replace('Dir', '/')}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2">
              <div className="text-xs text-slate-400">GitHub Remote API</div>
              <StatusBadge
                status={ghStatus.remoteConnected ? 'connected' : 'error'}
                size="xs"
              />
              <div className="text-[11px] text-slate-400">
                {ghStatus.remoteMessage}
              </div>
              {ghStatus.remoteStats && (
                <div className="font-mono text-[11px] text-cyan-300">
                  ★ {ghStatus.remoteStats.stars} · Forks {ghStatus.remoteStats.forks} · Issues {ghStatus.remoteStats.openIssues}
                </div>
              )}
            </div>
          </div>

          {/* Publish Verified Apps */}
          <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 font-display text-sm font-semibold text-white">
              Verified Applications under applications/
            </div>
            <div className="divide-y divide-slate-800/60">
              {apps.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No applications generated yet.
                </div>
              ) : (
                apps.map((app) => (
                  <div
                    key={app.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">
                        applications/{app.slug}/{' '}
                        <span className="font-mono text-[10px] text-slate-400">
                          ({app.name})
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Build: {app.buildStatus} · Tests: {app.testStatus} · Latest SHA: {app.latestCommitSha || 'uncommitted'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button"
                        disabled={
                          busyId === app.id ||
                          app.buildStatus !== 'passed' ||
                          app.testStatus !== 'passed'
                        }
                        onClick={() => void handleCommitApp(app.id, false)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
                      >
                        <GitCommit className="w-3.5 h-3.5 text-cyan-400" />
                        Commit Local
                      </button>
                      <button type="button"
                        disabled={
                          busyId === app.id ||
                          app.buildStatus !== 'passed' ||
                          app.testStatus !== 'passed'
                        }
                        onClick={() => void handleCommitApp(app.id, true)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 disabled:opacity-40 cursor-pointer"
                      >
                        Commit & Push
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {ghStatus.localCommits.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 font-display text-sm font-semibold text-white">
                Real Git Commit History
              </div>
              <div className="divide-y divide-slate-800/60">
                {ghStatus.localCommits.map((c) => (
                  <div
                    key={c.sha}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-mono"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-cyan-300 shrink-0">{c.sha}</span>
                      <span className="text-slate-200 truncate">{c.message}</span>
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0">
                      {c.author} · {new Date(c.date).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── EXECUTION HISTORY & ENGINEERING REPORTS ── */}
      {view === 'history' && (
        <div className="space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2">
              <History className="w-6 h-6 text-cyan-400" />
              Execution History & Engineering Reports
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Audit trail rehydrated from committed reports/daily/*.md (survives host restarts) merged with live SQLite reports and events, which reset when the free host restarts.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-2.5">
              <div className="text-xs font-mono uppercase text-slate-400">
                Engineering Reports ({reports.length})
              </div>
              {reports.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  No reports generated yet.
                </div>
              ) : (
                reports.map((rep) => (
                  <button type="button"
                    key={rep.id}
                    onClick={() => setSelectedReport(rep)}
                    className={`w-full text-left rounded-2xl border p-3.5 cursor-pointer ${
                      selectedReport?.id === rep.id
                        ? 'border-cyan-500/45 bg-[#0E1624]'
                        : 'border-slate-800 bg-[#0C1018]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <FileText className="w-4 h-4 text-violet-400 shrink-0" />
                      <span className="truncate">{rep.title}</span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 mt-1">
                      {rep.reportType} · {new Date(rep.createdAt).toLocaleString()}
                      {(rep.metrics as any)?.persisted
                        ? ` · persisted · ${(rep.metrics as any)?.source ?? rep.filePath ?? ''}`
                        : ' · live DB'}
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="lg:col-span-7 space-y-4">
              {selectedReport && (
                <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-5">
                  <MarkdownView content={selectedReport.markdown} />
                </div>
              )}

              <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2 text-sm font-semibold text-white">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  Raw System Event Log ({events.length})
                </div>
                <div className="divide-y divide-slate-800/60 max-h-80 overflow-y-auto">
                  {events.length === 0 && (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No live or persisted events yet. Daily reports committed to
                      reports/daily/ appear here after the next daily run.
                    </div>
                  )}
                  {events.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-4 py-2 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300">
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
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
