import { useEffect, useState } from 'react';
import { api, isAuthError } from '../lib/api';

/**
 * Observability: live in-memory traces (reset on host restart) plus
 * persisted sweep/agent/report/ML stats rehydrated from committed repo
 * history, so the page shows real numbers after a Render restart
 * instead of empty JSON. Operator-only; visitors see the locked state.
 */
export function ObservabilityPage() {
  const [data, setData] = useState<any>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .observability()
      .then((r) => setData(r))
      .catch((e) => {
        if (isAuthError(e)) setLocked(true);
        else setError(e instanceof Error ? e.message : 'Could not load observability.');
      });
  }, []);

  const report = data?.report;
  const persisted = data?.persisted;
  const agents: any[] = persisted?.sweep?.agents ?? [];
  const byAgent = Object.entries(report?.byAgent ?? {}) as Array<[string, any]>;
  const byProvider = Object.entries(report?.byProvider ?? {}) as Array<[string, any]>;

  const cards: Array<[string, string]> = persisted
    ? [
        ['Persisted report days', String(persisted.reports?.days ?? 0)],
        ['Latest report', String(persisted.reports?.latestDate ?? 'none')],
        ['Latest sweep clean', String(persisted.sweep?.latestClean ?? 'no sweep yet')],
        ['Sweep fix applied / refused', `${persisted.sweep?.totalFixApplied ?? 0} / ${persisted.sweep?.totalFixRefused ?? 0}`],
        ['ML patch attempts logged', String(persisted.ml?.attempts ?? 0)],
        ['Failure lessons stored', String(persisted.failures?.count ?? 0)],
        ['Live trace events (this process)', String(report?.totalEvents ?? 0)],
        ['Live success rate', report?.totalEvents ? `${Math.round((report.successRate ?? 0) * 100)}%` : 'no live traces yet'],
        ['Live estimated cost (USD)', String(report?.totalCostUsd ?? 0)],
      ]
    : [];

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <header>
        <h1 className="text-xl font-semibold text-white">Observability</h1>
        <p className="text-sm text-slate-400 mt-1">
          Persisted agent sweep, report and ML stats rehydrated from committed repo
          history (survives host restarts), plus live traces for this process.
        </p>
      </header>
      {locked && (
        <p className="text-sm text-amber-300">
          Operator locked — unlock with the operator token. Public view cannot see traces.
        </p>
      )}
      {error && <p className="text-sm text-rose-300">{error}</p>}
      {!data && !locked && !error && (
        <p className="text-sm text-slate-400">Loading observability…</p>
      )}
      {persisted && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {cards.map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-2xl font-semibold text-white mt-1">{value}</p>
              </div>
            ))}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
            <h2 className="text-sm font-semibold text-white">
              Agent sweep history (persisted, {persisted.sweep?.reportDaysWithSweep ?? 0} report day(s) with sweep)
            </h2>
            {agents.length === 0 ? (
              <p className="text-xs text-slate-400">
                No all-agent sweep recorded in committed daily reports yet. The next
                daily run writes one; nothing is backfilled or invented here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-slate-300">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="py-1 pr-3">Agent</th>
                      <th className="py-1 pr-3">Runs</th>
                      <th className="py-1 pr-3">Clean</th>
                      <th className="py-1 pr-3">Avg latency</th>
                      <th className="py-1 pr-3">Fix applied</th>
                      <th className="py-1 pr-3">Fix refused</th>
                      <th className="py-1 pr-3">Verified runs</th>
                      <th className="py-1">Last</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agents.map((a) => (
                      <tr key={a.slug} className="border-t border-slate-800/70">
                        <td className="py-1.5 pr-3 font-mono text-slate-100">{a.slug}</td>
                        <td className="py-1.5 pr-3">{a.runs}</td>
                        <td className="py-1.5 pr-3">{a.cleanRuns}/{a.runs} ({Math.round((a.cleanRate ?? 0) * 100)}%)</td>
                        <td className="py-1.5 pr-3">{a.avgLatencyMs} ms</td>
                        <td className="py-1.5 pr-3">{a.totalFixApplied}</td>
                        <td className="py-1.5 pr-3">{a.totalFixRefused}</td>
                        <td className="py-1.5 pr-3">{a.verifiedRuns}</td>
                        <td className="py-1.5">{a.lastOk ? 'clean' : 'failed'} · {a.lastDate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
              <h2 className="text-sm font-semibold text-white">Persisted report totals</h2>
              <ul className="text-xs text-slate-300 space-y-1">
                <li>Run sections: {persisted.reports?.runSections ?? 0}</li>
                <li>Issues discovered (sum of runs): {persisted.reports?.issuesDiscovered ?? 0}</li>
                <li>Tests passed / failed (sum of runs): {persisted.reports?.testsPassed ?? 0} / {persisted.reports?.testsFailed ?? 0}</li>
                <li>Commits pushed / verified (sum of runs): {persisted.reports?.commitsPushed ?? 0} / {persisted.reports?.commitsVerified ?? 0}</li>
                <li>Applications on disk: {persisted.stats?.applicationsOnDisk ?? 0} · Generated repos published: {persisted.stats?.generatedReposPublished ?? 0}</li>
              </ul>
              <p className="text-[11px] text-slate-500">{persisted.source}</p>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
              <h2 className="text-sm font-semibold text-white">ML attempts & failure memory</h2>
              <ul className="text-xs text-slate-300 space-y-1">
                <li>Guardrail ok: {JSON.stringify(persisted.ml?.byGuardrailOk ?? {})}</li>
                <li>Judge verdicts: {JSON.stringify(persisted.ml?.byJudgeVerdict ?? {})}</li>
                <li>Failures by stage: {JSON.stringify(persisted.failures?.byStage ?? {})}</li>
              </ul>
              {(persisted.failures?.latest ?? []).map((f: any, i: number) => (
                <p key={i} className="text-[11px] text-slate-400">
                  [{f.stage}] {f.task} — {f.lesson}
                </p>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
            <h2 className="text-sm font-semibold text-white">Live traces (this process only)</h2>
            <p className="text-[11px] text-slate-500">{data.liveNote}</p>
            {byAgent.length === 0 && byProvider.length === 0 ? (
              <p className="text-xs text-slate-400">
                No live traces recorded since this process started. That resets on
                every host restart; persisted stats above are the durable record.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
                <div>
                  <h3 className="font-semibold text-white mb-1">Agents</h3>
                  {byAgent.map(([name, v]) => (
                    <p key={name}>{name}: {v.ok}/{v.total} ok ({Math.round((v.successRate ?? 0) * 100)}%)</p>
                  ))}
                </div>
                <div>
                  <h3 className="font-semibold text-white mb-1">Providers</h3>
                  {byProvider.map(([name, v]) => (
                    <p key={name}>{name}: {v.ok}/{v.total} ok · quota used {v.quotaUsed}</p>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
