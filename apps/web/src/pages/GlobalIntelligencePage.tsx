import type { DiscoveredProblemDTO, ResearchSourceDTO } from '@vyntheryx/shared';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Hammer,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface GlobalIntelligencePageProps {
  workspaceId: string;
  onNavigate: (s: NavSection) => void;
}

export function GlobalIntelligencePage({
  workspaceId,
  onNavigate,
}: GlobalIntelligencePageProps) {
  const [sources, setSources] = useState<ResearchSourceDTO[]>([]);
  const [problems, setProblems] = useState<DiscoveredProblemDTO[]>([]);
  const [stats, setStats] = useState<{
    sourcesMonitored: number;
    sourcesScannedOk: number;
    sourcesFailed: number;
    totalDiscovered: number;
    verifiedProblems: number;
    emergingOpportunities: number;
    duplicatesBlocked: number;
    rejectedOpportunities: number;
    solutionsBuilt: number;
  } | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [persistenceNote, setPersistenceNote] = useState<string>('');

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await api.getGlobalOverview(workspaceId);
      setSources(res.sources);
      setProblems(res.problems);
      setStats(res.stats);
      setPersistenceNote(res.persistence ? `${res.persistence.note} Repo history: ${res.persistence.persistedReportDays} report day(s), ${res.persistence.issuesDiscoveredInReports} issue(s) discovered in reports, ${res.persistence.builtApplications} built application(s).` : '');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [workspaceId]);

  const handleDiagnosticAction = async (
    kind: 'discover' | 'execute',
  ) => {
    setBusy(kind);
    setBanner(null);
    setErrorMsg(null);
    try {
      if (kind === 'discover') {
        const res = await api.runGlobalDiscovery(workspaceId, true, false);
        setBanner(
          `Scanned ${res.result.sourcesScanned} public source(s); evaluated ${res.result.discovered.length} newly discovered problem(s).`,
        );
      } else {
        const res = await api.executeTopOpportunity(workspaceId);
        if (!res.outcome) {
          setBanner(
            'No unbuilt evaluated opportunities currently queued. Autonomous discovery checks sources on schedule.',
          );
        } else {
          setBanner(
            `Built ${res.outcome.application.name} (${res.outcome.application.language}) for "${res.outcome.problem.title}".`,
          );
        }
      }
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const visibleProblems =
    filterStatus === 'all'
      ? problems
      : filterStatus === 'verified'
        ? problems.filter(
            (p) =>
              p.classification === 'confirmed_problem' ||
              p.classification === 'reported_problem',
          )
        : filterStatus === 'duplicates_rejected'
          ? problems.filter(
              (p) => p.status === 'duplicate' || p.status === 'rejected',
            )
          : problems.filter((p) => p.status === filterStatus);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-[11px] font-mono text-cyan-300 mb-2">
            <Globe className="w-3 h-3" />
            SELF-DIRECTED GLOBAL INTELLIGENCE · ZERO MANUAL PROMPTING
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Global Autonomous Problem Discovery
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Monitors public engineering feeds on background schedules, verifies real pain points with evidence URLs, eliminates duplicates, scores opportunities, and routes solutions to multi-language builders automatically.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button"
            disabled={busy !== null}
            onClick={() => void handleDiagnosticAction('discover')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-[#0C1018] text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            {busy === 'discover' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Run Discovery Pass
          </button>
          <button type="button"
            disabled={busy !== null}
            onClick={() => void handleDiagnosticAction('execute')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-400 text-slate-950 text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-40"
          >
            {busy === 'execute' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Hammer className="w-3.5 h-3.5" />
            )}
            Build Top Opportunity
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
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg || banner}</span>
        </div>
      )}

      {persistenceNote && (
        <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3.5 text-xs text-cyan-100">
          {persistenceNote}
        </div>
      )}

      {/* Opportunity Funnel Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Sources Monitored', val: stats?.sourcesMonitored ?? 0, sub: `${stats?.sourcesScannedOk ?? 0} healthy` },
          { label: 'Discovered Total', val: stats?.totalDiscovered ?? 0, sub: `${stats?.sourcesFailed ?? 0} scan errors` },
          { label: 'Verified Problems', val: stats?.verifiedProblems ?? 0, sub: 'Multi-evidence' },
          { label: 'Emerging Opps', val: stats?.emergingOpportunities ?? 0, sub: 'Ranked backlog' },
          { label: 'Duplicates / Rejected', val: (stats?.duplicatesBlocked ?? 0) + (stats?.rejectedOpportunities ?? 0), sub: 'Anti-duplication' },
          { label: 'Solutions Built', val: stats?.solutionsBuilt ?? 0, sub: 'Delivered to Library' },
        ].map((c) => (
          <div
            key={c.label}
            className="rounded-2xl border border-slate-800 bg-[#0C1018] p-3.5"
          >
            <div className="text-[11px] text-slate-400">{c.label}</div>
            <div className="font-display text-2xl font-bold text-white mt-1">
              {loading ? '—' : c.val}
            </div>
            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
              {c.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Permitted Public Sources Registry */}
      <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Permitted Global Research Sources Registry ({sources.length})
            </h2>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            Rate-limit & SSRF compliant · 4h automated schedule
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/60 text-slate-400 font-mono text-[11px]">
              <tr>
                <th className="px-4 py-2.5">Source</th>
                <th className="px-4 py-2.5">Feed Type</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Items Found</th>
                <th className="px-4 py-2.5">Last Scan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {sources.map((src) => (
                <tr key={src.id} className="hover:bg-slate-900/30">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-100">{src.name}</div>
                    <div className="text-[10px] font-mono text-slate-500 truncate max-w-xs">
                      {src.endpointUrl}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-cyan-300">
                    {src.sourceType}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge
                      status={
                        src.scanStatus === 'ok'
                          ? 'ready'
                          : src.scanStatus === 'never'
                            ? 'pending'
                            : 'failed'
                      }
                      size="xs"
                    />
                    {src.lastError && (
                      <div className="text-[10px] text-rose-300 mt-0.5 max-w-xs truncate">
                        {src.lastError}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-200">
                    {src.itemsDiscovered}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                    {src.lastScannedAt
                      ? new Date(src.lastScannedAt).toLocaleString()
                      : 'Scheduled'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Evaluated Problem & Opportunity Intelligence */}
      <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Opportunity Intelligence & Cognitive Decisions ({visibleProblems.length})
            </h2>
          </div>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="rounded-lg bg-[#07090F] border border-slate-700 px-2.5 py-1 text-xs text-slate-200"
          >
            <option value="all">All Discoveries</option>
            <option value="verified">Confirmed / Reported Problems</option>
            <option value="evaluated">Ready to Build</option>
            <option value="built">Built Solutions</option>
            <option value="duplicates_rejected">Duplicates & Rejected</option>
          </select>
        </div>

        <div className="divide-y divide-slate-800/70">
          {visibleProblems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No discovered problems persisted yet. Background discovery scans every 4 hours, or click <strong className="text-slate-200">Run Discovery Pass</strong> above to inspect live feeds immediately.
            </div>
          ) : (
            visibleProblems.map((prob) => (
              <div key={prob.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-semibold text-white">
                        {prob.title}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px]">
                        Score {prob.overallScore}/100
                      </span>
                      <span className="px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 font-mono text-[10px]">
                        {prob.decision} · {prob.recommendedLanguage}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                        {prob.classification}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{prob.description}</p>
                  </div>
                  <StatusBadge
                    status={
                      prob.status === 'built' || prob.status === 'published'
                        ? 'completed'
                        : prob.status === 'rejected' || prob.status === 'duplicate'
                          ? 'cancelled'
                          : 'running'
                    }
                    size="xs"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] bg-[#07090F] rounded-xl p-2.5 border border-slate-800/70">
                  <div>
                    <span className="font-mono text-slate-500">Evidence:</span>{' '}
                    <a
                      href={prob.sourceUrl}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      className="text-cyan-400 hover:underline inline-flex items-center gap-1"
                    >
                      {prob.sourceName}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <div className="text-slate-400 mt-0.5">{prob.evidenceSummary}</div>
                  </div>
                  <div>
                    <span className="font-mono text-slate-500">Scorecard:</span>{' '}
                    <span className="text-slate-200 font-mono">
                      Impact {prob.impactScore} · Feasibility {prob.feasibilityScore} · Complexity {prob.complexityScore} · SecRisk {prob.securityRiskScore}
                    </span>
                    <div className="text-slate-400 mt-0.5">Audience: {prob.targetAudience}</div>
                  </div>
                  <div>
                    <span className="font-mono text-slate-500">Decision Rationale:</span>
                    <div className="text-slate-300 mt-0.5">{prob.decisionRationale}</div>
                    {prob.linkedAppId && (
                      <button type="button"
                        onClick={() => onNavigate('library')}
                        className="mt-1 text-emerald-400 font-mono hover:underline cursor-pointer"
                      >
                        View Built Solution in Library →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
