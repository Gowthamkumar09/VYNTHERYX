import { useEffect, useState } from 'react';
import { api, isAuthError } from '../lib/api';

/**
 * Issue Scout dashboard: external good-first-issues scored by the scout
 * agent, plus solver proposals. Proposals are drafts awaiting operator
 * approval — nothing is commented or submitted to GitHub automatically.
 */
export function IssueScoutPage() {
  const [state, setState] = useState<any>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = () => {
    api.issueScout()
      .then((r) => { setState(r.scout); setLoadError(''); })
      .catch((e) => {
        if (isAuthError(e)) setLocked(true);
        else setLoadError(e instanceof Error ? e.message : 'Could not load scouted issues.');
      });
  };
  useEffect(() => {
    load();
    // Scout refreshes every 30 min on the server; keep the page current
    // without a manual refresh.
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const run = async () => {
    setBusy('scout');
    try { setState((await api.runIssueScout()).scout); }
    catch (e) { if (isAuthError(e)) setLocked(true); }
    setBusy('');
  };
  const propose = async (url: string) => {
    setBusy(url);
    try { await api.proposeSolution(url); load(); }
    catch (e) { if (isAuthError(e)) setLocked(true); }
    setBusy('');
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Issue Scout</h1>
          <p className="text-sm text-slate-400 mt-1">
            External good-first-issues, scored for quality. Solver proposals are
            drafts — operator approves, human submits. No spam PRs.
          </p>
          {state && (
            <p className="text-xs text-slate-500 mt-1">
              {(state.issues ?? []).length} external issue(s) found
              {state.lastRunAt ? ` · last scout run ${new Date(state.lastRunAt).toLocaleString()}` : ' · scout has not run yet on this instance'}
              {' · refreshes every 30 min'}
            </p>
          )}
          {loadError && <p className="text-xs text-rose-300 mt-1">Load failed: {loadError}</p>}
          {state?.error && <p className="text-xs text-amber-300 mt-1">Scout error: {state.error}</p>}
        </div>
        <button type="button"
          onClick={run}
          disabled={busy === 'scout'}
          className="rounded-full bg-emerald-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
        >
          {busy === 'scout' ? 'Scouting…' : 'Run scout'}
        </button>
      </header>
      {locked && (
        <p className="text-sm text-amber-300">
          Operator locked — issues above are public, but running the scout and solver proposals need the operator token (unlock in Settings).
        </p>
      )}
      <section className="space-y-3">
        {(state?.issues ?? []).map((issue: any) => (
          <article key={issue.url} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                {issue.score}/100
              </span>
              <span className="text-xs text-slate-400">{issue.repo} #{issue.number}</span>
              <span className="text-xs text-slate-500">{issue.comments} comments</span>
              {issue.language && (
                <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-xs font-semibold text-sky-300">
                  {issue.language} → {issue.assignedAgent}
                </span>
              )}
            </div>
            <a href={issue.url} target="_blank" rel="noreferrer noopener noreferrer" className="mt-2 block font-medium text-white hover:underline">
              {issue.title}
            </a>
            <p className="mt-1 text-xs text-slate-400">{(issue.reasons ?? []).join(' · ')}</p>
            <button type="button"
              onClick={() => propose(issue.url)}
              disabled={busy === issue.url}
              className="mt-3 rounded-full border border-slate-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy === issue.url ? 'Researching…' : 'Solver: deep-research proposal'}
            </button>
          </article>
        ))}
        {state && (state.issues ?? []).length === 0 && (
          <p className="text-sm text-slate-400">No scouted issues yet on this instance — the always-on scout runs every 30 min, or unlock operator and press Run scout.</p>
        )}
      </section>
      {(state?.proposals ?? []).length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-white">Solver proposals (awaiting your approval)</h2>
          {state.proposals.map((p: any) => (
            <article key={p.issueUrl} className="rounded-2xl border border-amber-400/30 bg-slate-900/60 p-4">
              <a href={p.issueUrl} target="_blank" rel="noreferrer noopener noreferrer" className="text-sm font-medium text-amber-200 hover:underline">
                {p.issueUrl}
              </a>
              <p className="mt-2 text-sm text-slate-200">{p.summary}</p>
              {(['rootCauseHypotheses', 'filesToInspect', 'fixPlan', 'testPlan', 'risks'] as const).map((k) => (
                <div key={k} className="mt-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">{k}</h3>
                  <ul className="mt-1 list-disc pl-5 text-sm text-slate-300">
                    {(p[k] ?? []).map((line: string) => <li key={line}>{line}</li>)}
                  </ul>
                </div>
              ))}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
