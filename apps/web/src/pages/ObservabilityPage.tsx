import { useEffect, useState } from 'react';
import { api, isAuthError } from '../lib/api';

/** Observability: traces, agent success, provider quota/cost. Operator-only data; visitors see locked state. */
export function ObservabilityPage() {
  const [report, setReport] = useState<any>(null);
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    api.observability().then((r) => setReport(r.report)).catch((e) => { if (isAuthError(e)) setLocked(true); });
  }, []);
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <header>
        <h1 className="text-xl font-semibold text-white">Observability</h1>
        <p className="text-sm text-slate-400 mt-1">Traces, agent success rate, provider quota and cost.</p>
      </header>
      {locked && <p className="text-sm text-amber-300">Operator locked — unlock with the operator token. Public view cannot see traces.</p>}
      {report && (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            ['Events', report.totalEvents],
            ['Success rate', `${Math.round((report.successRate ?? 0) * 100)}%`],
            ['Cost (USD)', report.totalCostUsd],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-500">{label}</p>
              <p className="text-2xl font-semibold text-white mt-1">{String(value)}</p>
            </div>
          ))}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:col-span-3">
            <h2 className="text-sm font-semibold text-white">Agents</h2>
            <pre className="text-xs text-slate-300 mt-2 overflow-x-auto">{JSON.stringify(report.byAgent, null, 2)}</pre>
            <h2 className="text-sm font-semibold text-white mt-4">Providers</h2>
            <pre className="text-xs text-slate-300 mt-2 overflow-x-auto">{JSON.stringify(report.byProvider, null, 2)}</pre>
          </div>
        </section>
      )}
    </div>
  );
}
