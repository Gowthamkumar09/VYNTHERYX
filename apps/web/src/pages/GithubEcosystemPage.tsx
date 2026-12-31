import type {
  BotRepositoryDTO,
  DailyEngineeringReportDTO,
  GithubIssueRecordDTO,
  IssueCategory,
} from '@vyntheryx/shared';
import {
  Activity,
  Bot,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface GithubEcosystemPageProps {
  workspaceId: string;
  onNavigate: (s: NavSection) => void;
}

export function GithubEcosystemPage({
  workspaceId,
  onNavigate,
}: GithubEcosystemPageProps) {
  const [data, setData] = useState<Awaited<
    ReturnType<typeof api.getEcosystemOverview>
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [issueFilter, setIssueFilter] = useState<string>('all');

  // Create issue modal
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [issueTitle, setIssueTitle] = useState('');
  const [issueProblem, setIssueProblem] = useState('');
  const [issueExpected, setIssueExpected] = useState('');
  const [issueCriteria, setIssueCriteria] = useState(
    'Tests pass\nZero security regressions',
  );
  const [issueCategory, setIssueCategory] =
    useState<IssueCategory>('enhancement');
  const [issuePriority, setIssuePriority] = useState<
    'critical' | 'high' | 'medium' | 'low'
  >('medium');

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.getEcosystemOverview(workspaceId);
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [workspaceId]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setErrorMsg(null);
    setBanner(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAction('issue', async () => {
      const res = await api.createGithubIssue({
        workspaceId,
        title: issueTitle.trim(),
        problem: issueProblem.trim(),
        expectedBehavior: issueExpected.trim(),
        acceptanceCriteria: issueCriteria
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        category: issueCategory,
        priority: issuePriority,
      });
      setBanner(
        res.created
          ? `Created GitHub Issue #${res.issue.issueNumber} (${res.issue.repoFullName}).`
          : `Reused existing matching open Issue #${res.issue.issueNumber} to prevent duplicates.`,
      );
      setShowIssueModal(false);
      setIssueTitle('');
      setIssueProblem('');
      setIssueExpected('');
    });
  };

  const ov = data?.overview;
  const reports = data?.reports ?? [];
  const latestReport: DailyEngineeringReportDTO | null = reports[0] ?? null;
  // DB report rows reset on host restart; committed reports/daily/*.md
  // are the durable fallback, labelled by source wherever shown.
  const persisted = data?.persisted;
  const persistedReports = data?.persistedReports ?? persisted?.dailyReports ?? [];
  const latestPersisted = persistedReports[0] ?? null;
  const sched = data?.schedule;

  const filteredIssues: GithubIssueRecordDTO[] = (ov?.issues ?? []).filter(
    (iss) => {
      if (issueFilter === 'all') return true;
      return iss.category === issueFilter || iss.labels.includes(issueFilter);
    },
  );

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-[11px] font-mono text-cyan-300 mb-2">
            <GitBranch className="w-3 h-3" />
            VYNTHERYX GITHUB ENGINEERING ECOSYSTEM
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Main Repository, Specialised Bot Fleet & Daily Engineering
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Live verified GitHub status, 25 modular agents in the monorepo (agents/), deduplicated Issues, and 06:00 AM IST ten-meaningful-commit tracker.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('sync', async () => {
                await api.syncEcosystem(workspaceId);
                setBanner('Synced live GitHub repository metadata, commits, issues, and workflows.');
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 hover:border-cyan-500/50 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${busyAction === 'sync' ? 'animate-spin text-cyan-400' : ''}`}
            />
            Sync GitHub
          </button>

          <button type="button"
            disabled={busyAction !== null}
            onClick={() => setShowIssueModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 hover:border-violet-500/50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-violet-400" />
            New Issue
          </button>

          <button type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('topics', async () => {
                const res = await api.updateEcosystemTopics(workspaceId);
                setBanner(
                  `Updated repository description and ${res.result.topics.length} GitHub topics on Gowthamkumar09/VYNTHERYX.`,
                );
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-xs text-slate-200 hover:border-emerald-500/50 cursor-pointer disabled:opacity-40"
          >
            Apply Topics
          </button>

          <button type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('consolidate', async () => {
                const res = await api.consolidateLegacyBots(workspaceId);
                setBanner(
                  `Consolidated & archived ${res.result.archived.length} standalone repos (${res.result.skipped.length} skipped).`,
                );
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/20 border border-violet-500/40 text-violet-200 text-xs font-semibold hover:bg-violet-500/30 cursor-pointer disabled:opacity-40"
          >
            {busyAction === 'consolidate' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Rocket className="w-3.5 h-3.5" />
            )}
            Consolidate & Archive Legacy Bots
          </button>

          <button type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('daily', async () => {
                const res = await api.runDailyEngineeringNow(workspaceId, 10);
                setBanner(
                  `Daily Engineering Workflow completed (${res.report.status}): ${res.report.commitsVerified}/${res.report.targetCommits} verified commits.`,
                );
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-400 text-slate-950 text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-40"
          >
            {busyAction === 'daily' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Run Daily Engineering
          </button>
        </div>
      </div>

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

      {loading && !ov ? (
        <div className="p-8 text-xs font-mono text-slate-400">
          Loading GitHub Ecosystem telemetry...
        </div>
      ) : (
        <>
          {/* A. MAIN REPOSITORY + C. DAILY COMMIT TRACKER + E. AUTOMATION STATUS */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* A. Main Repository */}
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase text-cyan-300">
                  A. Main Repository
                </span>
                <StatusBadge
                  status={ov?.connected ? 'connected' : 'error'}
                  size="xs"
                />
              </div>
              <div className="flex items-center justify-between">
                <a
                  href={ov?.mainRepo.htmlUrl}
                  target="_blank"
                  rel="noreferrer noopener noreferrer"
                  className="font-display text-base font-bold text-white hover:text-cyan-300 inline-flex items-center gap-1.5"
                >
                  {ov?.mainRepo.fullName}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  {ov?.mainRepo.defaultBranch}
                </span>
              </div>
              <div className="text-xs text-slate-400 space-y-1 font-mono">
                <div>
                  Latest Commit:{' '}
                  {ov?.mainRepo.latestCommitUrl ? (
                    <a
                      href={ov.mainRepo.latestCommitUrl}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      className="text-cyan-300 hover:underline"
                    >
                      {ov.mainRepo.latestCommitSha}
                    </a>
                  ) : (
                    'None synced'
                  )}
                </div>
                {ov?.mainRepo.latestCommitMessage && (
                  <div className="text-slate-300 truncate">
                    {ov.mainRepo.latestCommitMessage}
                  </div>
                )}
                <div>
                  Issues: {ov?.mainRepo.openIssues ?? 0} open ·{' '}
                  {ov?.mainRepo.closedIssues ?? 0} closed · PRs:{' '}
                  {ov?.mainRepo.openPullRequests ?? 0}
                </div>
                <div>
                  Stars: {ov?.mainRepo.stars ?? 0} · Forks: {ov?.mainRepo.forks ?? 0} ·
                  14d Views: {ov?.mainRepo.views14d ?? '—'} · Clones: {ov?.mainRepo.clones14d ?? '—'}
                </div>
                {(ov?.mainRepo.topics?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {ov!.mainRepo.topics!.slice(0, 6).map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-cyan-300"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
                <div>
                  CI Workflow:{' '}
                  {ov?.mainRepo.latestWorkflow ? (
                    <a
                      href={ov.mainRepo.latestWorkflow.htmlUrl}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      className="text-emerald-300 hover:underline"
                    >
                      {ov.mainRepo.latestWorkflow.name} (
                      {ov.mainRepo.latestWorkflow.conclusion ||
                        ov.mainRepo.latestWorkflow.status}
                      )
                    </a>
                  ) : (
                    'No workflow runs yet'
                  )}
                </div>
              </div>
            </div>

            {/* C. Daily Commit Tracker */}
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase text-emerald-300">
                  C. Daily Commit Tracker
                </span>
                <Target className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-3xl font-bold text-white">
                  {latestReport?.commitsVerified ??
                    latestPersisted?.latestCommitsVerified ??
                    0}
                </span>
                <span className="font-mono text-xs text-slate-400">
                  / {latestReport?.targetCommits ?? latestPersisted?.targetCommits ?? 10}{' '}
                  verified daily target
                  {!latestReport && latestPersisted
                    ? ` · latest committed report ${latestPersisted.date} (${latestPersisted.path})`
                    : ''}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="bg-[#07090F] p-2 rounded-lg border border-slate-800">
                  Useful Commits:{' '}
                  {latestReport?.commitsCreated ??
                    latestPersisted?.latestCommitsCreated ??
                    0}
                </div>
                <div className="bg-[#07090F] p-2 rounded-lg border border-slate-800">
                  Pushed:{' '}
                  {latestReport?.commitsPushed ??
                    latestPersisted?.latestCommitsPushed ??
                    0}
                </div>
                <div className="bg-[#07090F] p-2 rounded-lg border border-slate-800">
                  {latestReport
                    ? `Pending: ${latestReport.pendingWork.length}`
                    : `Report days in repo: ${persisted?.dailyReportDays ?? 0}`}
                </div>
                <div className="bg-[#07090F] p-2 rounded-lg border border-slate-800">
                  {latestReport
                    ? `Failed: ${latestReport.failedOperations.length}`
                    : `All-25 sweep: ${
                        latestPersisted?.sweepTotal
                          ? `${latestPersisted.sweepClean}/${latestPersisted.sweepTotal} clean`
                          : 'not in latest report'
                      }`}
                </div>
              </div>
            </div>

            {/* E. Automation Status */}
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase text-violet-300">
                  E. Automation Status
                </span>
                <CalendarClock className="w-4 h-4 text-violet-400" />
              </div>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Scheduler</span>
                  <StatusBadge
                    status={sched?.enabled ? 'ready' : 'cancelled'}
                    size="xs"
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Next Execution</span>
                  <span className="font-mono text-[11px] text-white">
                    {sched?.nextExecutionIst}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Worker Queue</span>
                  <span className="font-mono text-[11px] text-cyan-300">
                    {sched?.workerStatus || 'idle'} ({sched?.jobs?.length ?? 0} jobs)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">GitHub API</span>
                  <StatusBadge
                    status={ov?.connected ? 'connected' : 'error'}
                    size="xs"
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">AI Provider</span>
                  <button type="button"
                    onClick={() => onNavigate('settings')}
                    className="cursor-pointer"
                  >
                    <StatusBadge
                      status={data?.hasAiProvider ? 'ready' : 'error'}
                      size="xs"
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* B. SPECIALISED BOT REPOSITORIES */}
          <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-violet-400" />
                <h2 className="font-display text-sm font-semibold text-white">
                  B. Specialised Bot Repositories ({ov?.botRepositories.length ?? 0})
                </h2>
              </div>
              <span className="font-mono text-[10px] text-slate-500">
                Developed and maintained by VYNTHERYX AI
              </span>
            </div>

            {(ov?.botRepositories.length ?? 0) === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400 space-y-1">
                <p>
                  No standalone bot repositories in the live DB (rows reset
                  when the free host restarts). The 25 agents live in this
                  monorepo under <code>agents/</code> — that is the
                  consolidated fleet, not 12 separate repos.
                </p>
                {persisted && (
                  <p className="font-mono text-[11px] text-slate-500">
                    Persisted (repo): {persisted.generatedReposPublished}{' '}
                    generated repos published (README table) ·{' '}
                    {persisted.applicationsOnDisk} applications on disk ·{' '}
                    {persisted.dailyReportDays} daily report days
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {ov!.botRepositories.map((bot: BotRepositoryDTO) => (
                  <div
                    key={bot.id}
                    className="rounded-xl border border-slate-800 bg-[#080B12] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={bot.htmlUrl}
                        target="_blank"
                        rel="noreferrer noopener noreferrer"
                        className="font-semibold text-xs text-cyan-300 hover:underline inline-flex items-center gap-1"
                      >
                        {bot.repoName}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <StatusBadge status={bot.devStatus} size="xs" />
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2">
                      {bot.description}
                    </p>
                    <div className="font-mono text-[10px] text-slate-500 flex justify-between">
                      <span>SHA: {bot.latestCommitSha || '—'}</span>
                      <span>Open Issues: {bot.openIssuesCount}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* D. ISSUE INTELLIGENCE & F. ENGINEERING ACTIVITY */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-white">
                  D. Issue Intelligence ({filteredIssues.length})
                </h2>
                <select
                  value={issueFilter}
                  onChange={(e) => setIssueFilter(e.target.value)}
                  className="rounded-lg bg-[#07090F] border border-slate-800 px-2 py-1 text-xs text-slate-200"
                >
                  <option value="all">All Categories</option>
                  <option value="bug">Bugs</option>
                  <option value="feature">Features</option>
                  <option value="security">Security</option>
                  <option value="performance">Performance</option>
                  <option value="documentation">Documentation</option>
                  <option value="testing">Testing</option>
                </select>
              </div>
              <div className="divide-y divide-slate-800/60 max-h-72 overflow-y-auto">
                {filteredIssues.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No tracked GitHub Issues yet.
                  </div>
                ) : (
                  filteredIssues.map((iss) => (
                    <div key={iss.id} className="py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={iss.htmlUrl}
                          target="_blank"
                          rel="noreferrer noopener noreferrer"
                          className="font-medium text-slate-100 hover:text-cyan-300 truncate"
                        >
                          #{iss.issueNumber} {iss.title}
                        </a>
                        <StatusBadge status={iss.state} size="xs" />
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {iss.repoFullName} · {iss.category} · {iss.priority}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400" />
                <h2 className="font-display text-sm font-semibold text-white">
                  F. Verified GitHub Engineering Activity
                </h2>
              </div>
              <div className="divide-y divide-slate-800/60 max-h-72 overflow-y-auto">
                {(ov?.recentCommits ?? []).length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No remote commits synced yet.
                  </div>
                ) : (
                  ov!.recentCommits.slice(0, 12).map((c, idx) => (
                    <div
                      key={`${c.sha}-${idx}`}
                      className="py-2 flex items-center justify-between gap-2 text-xs font-mono"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <GitCommit className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <a
                          href={c.url}
                          target="_blank"
                          rel="noreferrer noopener noreferrer"
                          className="text-cyan-300 hover:underline shrink-0"
                        >
                          {c.sha}
                        </a>
                        <span className="text-slate-200 truncate">
                          {c.message}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        {c.repo.split('/')[1]}
                      </span>
                    </div>
                  ))
                )}
                {(ov?.recentPullRequests ?? []).map((pr) => (
                  <div
                    key={`${pr.repo}-${pr.number}`}
                    className="py-2 flex items-center justify-between gap-2 text-xs font-mono"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GitPullRequest className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer noopener noreferrer"
                        className="text-violet-300 hover:underline truncate"
                      >
                        PR #{pr.number}: {pr.title}
                      </a>
                    </div>
                    <StatusBadge status={pr.state} size="xs" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* VYNTHERYX DAILY ENGINEERING REPORT */}
          <div className="rounded-2xl border border-cyan-500/30 bg-[#0C1018] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  VYNTHERYX DAILY ENGINEERING REPORT
                </h2>
                <p className="text-xs text-slate-400">
                  Stage-by-stage verified engineering metrics (Identified → In Progress → Implemented → Tested → Committed → Pushed → Verified)
                </p>
              </div>
              {latestReport && (
                <StatusBadge status={latestReport.status} />
              )}
            </div>

            {!latestReport && persistedReports.length > 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-400">
                  No live DB report rows (they reset when the free host
                  restarts). Showing {persistedReports.length} persisted
                  report day(s) committed under <code>reports/daily/</code> —
                  totals sum that day&apos;s appended run sections.
                </p>
                <div className="divide-y divide-slate-800/60 max-h-80 overflow-y-auto">
                  {persistedReports.map((rep) => (
                    <div key={rep.date} className="py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <a
                          href={`https://github.com/Gowthamkumar09/VYNTHERYX/blob/main/${rep.path}`}
                          target="_blank"
                          rel="noreferrer noopener noreferrer"
                          className="font-semibold text-slate-100 hover:text-cyan-300"
                        >
                          {rep.date} · {rep.path}
                        </a>
                        <span className="font-mono text-[10px] text-slate-500">
                          {rep.runs} run(s)
                          {rep.sweepTotal
                            ? ` · sweep ${rep.sweepClean}/${rep.sweepTotal} clean`
                            : ''}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {rep.issuesDiscovered} issues discovered ·{' '}
                        {rep.testsPassed} tests passed / {rep.testsFailed}{' '}
                        failed · {rep.commitsVerified} commits verified
                        {rep.targetCommits
                          ? ` (latest run ${rep.latestCommitsVerified ?? 0}/${rep.targetCommits})`
                          : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : !latestReport ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No Daily Engineering Report recorded yet. Click{' '}
                <strong>Run Daily Engineering</strong> above or wait for the{' '}
                <code>06:00 AM IST</code> scheduled cycle.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs font-mono">
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Date (IST)</div>
                    <div className="text-white font-semibold mt-0.5">
                      {latestReport.runDateIst}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Repos Inspected</div>
                    <div className="text-white font-semibold mt-0.5">
                      {latestReport.reposInspected}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Issues Discovered / New</div>
                    <div className="text-white font-semibold mt-0.5">
                      {latestReport.issuesDiscovered} / {latestReport.issuesCreated}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Tests Pass / Fail</div>
                    <div className="text-emerald-300 font-semibold mt-0.5">
                      {latestReport.testsPassed} / {latestReport.testsFailed}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Bugs / Features</div>
                    <div className="text-white font-semibold mt-0.5">
                      {latestReport.bugsFixed} / {latestReport.featuresImplemented}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#07090F] border border-slate-800 p-3">
                    <div className="text-slate-500">Verified Commits</div>
                    <div className="text-cyan-300 font-semibold mt-0.5">
                      {latestReport.commitsVerified} / {latestReport.targetCommits}
                    </div>
                  </div>
                </div>

                {latestReport.items.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-mono uppercase text-slate-400">
                      Task Execution Pipeline ({latestReport.items.length})
                    </div>
                    {latestReport.items.map((it) => (
                      <div
                        key={it.id}
                        className="rounded-xl border border-slate-800 bg-[#080B12] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            <span className="font-semibold text-white">
                              {it.title}
                            </span>
                            <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                              {it.stage}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {it.repoFullName} · {it.assignedAgent} ·{' '}
                            {it.filesChanged.join(', ')}
                            {it.error && ` · Error: ${it.error}`}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          {it.issueUrl && (
                            <a
                              href={it.issueUrl}
                              target="_blank"
                              rel="noreferrer noopener noreferrer"
                              className="text-violet-300 hover:underline"
                            >
                              Issue #{it.issueNumber}
                            </a>
                          )}
                          {it.commitUrl && (
                            <a
                              href={it.commitUrl}
                              target="_blank"
                              rel="noreferrer noopener noreferrer"
                              className="text-emerald-300 hover:underline"
                            >
                              {it.commitSha}
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {latestReport.pendingWork.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200 space-y-1">
                    <strong>Pending / Unmet Daily Target:</strong>
                    {latestReport.pendingWork.map((p, i) => (
                      <div key={i}>• {p}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* Create Issue Modal */}
      {showIssueModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setShowIssueModal(false)}
        >
          <form
            onSubmit={handleCreateIssue}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3"
          >
            <h3 className="font-display text-base font-semibold text-white">
              Create Deduplicated GitHub Issue
            </h3>
            <input
              required
              value={issueTitle}
              onChange={(e) => setIssueTitle(e.target.value)}
              placeholder="[BUG] or improvement title..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={issueCategory}
                onChange={(e) =>
                  setIssueCategory(e.target.value as IssueCategory)
                }
                className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="bug">bug</option>
                <option value="enhancement">enhancement</option>
                <option value="security">security</option>
                <option value="performance">performance</option>
                <option value="documentation">documentation</option>
                <option value="testing">testing</option>
                <option value="feature">feature</option>
                <option value="maintenance">maintenance</option>
                <option value="agent-improvement">agent-improvement</option>
                <option value="automation">automation</option>
              </select>
              <select
                value={issuePriority}
                onChange={(e) =>
                  setIssuePriority(
                    e.target.value as 'critical' | 'high' | 'medium' | 'low',
                  )
                }
                className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={issueProblem}
              onChange={(e) => setIssueProblem(e.target.value)}
              placeholder="Problem description or improvement proposal..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white"
            />
            <textarea
              required
              rows={2}
              value={issueExpected}
              onChange={(e) => setIssueExpected(e.target.value)}
              placeholder="Expected behavior..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white"
            />
            <textarea
              rows={2}
              value={issueCriteria}
              onChange={(e) => setIssueCriteria(e.target.value)}
              placeholder="Acceptance criteria (one per line)..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Create / Link Issue
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
