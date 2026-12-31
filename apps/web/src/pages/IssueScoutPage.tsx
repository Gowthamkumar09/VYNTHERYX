import { useEffect, useState } from 'react';
import { api, isAuthError } from '../lib/api';
import { WorkflowChart, type WorkflowNode } from '../components/WorkflowChart';

/**
 * Issue Scout dashboard: external good-first-issues scored by the scout
 * agent, plus solver proposals. Proposals are drafts awaiting operator
 * approval — nothing is commented or submitted to GitHub automatically.
 */

function solveNodes(run: any, starting: boolean): WorkflowNode[] {
  const stages = run?.stages ?? [
    { key: 'picked', label: 'Pick random issue', status: 'running', detail: 'Refreshing scout and picking one issue at random' },
    { key: 'fetching', label: 'Fetch issue details', status: 'pending', detail: 'Waiting' },
    { key: 'researching', label: 'Deep research', status: 'pending', detail: 'Waiting' },
    { key: 'planning', label: 'Fix + test plan', status: 'pending', detail: 'Waiting' },
    { key: 'approval', label: 'Awaiting your approval', status: 'pending', detail: 'Waiting' },
  ];
  return stages.map((stage: any, i: number) => ({
    id: stage.key,
    title: stage.label,
    subtitle: run?.assignedAgent ?? 'solver-agent',
    status: stage.status === 'done' ? 'done' : stage.status,
    badge: `stage ${i + 1}/${stages.length}`,
    detail: stage.detail,
    dependsOn: i === 0 ? [] : [stages[i - 1].key],
    kind: i === stages.length - 1 ? 'ship' : 'agent',
  }));
}

const PROPOSAL_SECTIONS = [
  ['rootCauseHypotheses', 'Root-cause hypotheses'],
  ['filesToInspect', 'Files to inspect'],
  ['fixPlan', 'Fix plan'],
  ['testPlan', 'Test plan'],
  ['risks', 'Risks'],
] as const;

function isRealDraft(p: any): boolean {
  return !!p && (p.fixPlan?.length ?? 0) >= 2 && (p.testPlan?.length ?? 0) >= 1
    && (p.rootCauseHypotheses?.length ?? 0) >= 1 && String(p.summary ?? '').trim().length >= 40;
}

function ProposalCard({ p }: { p: any }) {
  const real = isRealDraft(p);
  return (
    <article className={`rounded-2xl border bg-slate-900/60 p-4 ${real ? 'border-amber-400/30' : 'border-rose-400/40'}`}>
      <a href={p.issueUrl} target="_blank" rel="noreferrer noopener noreferrer" className="text-sm font-medium text-amber-200 hover:underline">
        {p.issueUrl}
      </a>
      <p className="mt-1 text-xs text-slate-400">
        {p.assignedAgent ? `${p.assignedAgent} · ` : ''}
        {(p.fixPlan ?? []).length} fix step(s) · {(p.testPlan ?? []).length} test step(s)
        {p.createdAt ? ` · ${new Date(p.createdAt).toLocaleString()}` : ''}
      </p>
      {!real && (
        <p className="mt-2 text-sm text-rose-300">
          Empty/incomplete draft — not a real proposal. It is not ready for approval; press Run scout to retry.
        </p>
      )}
      <p className="mt-2 text-sm text-slate-200">{p.summary}</p>
      {PROPOSAL_SECTIONS.map(([k, label]) => (
        <div key={k} className="mt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            {label} ({(p[k] ?? []).length})
          </h3>
          {(p[k] ?? []).length > 0 ? (
            <ol className="mt-1 list-decimal pl-5 text-sm text-slate-300">
              {(p[k] ?? []).map((line: string, i: number) => <li key={`${k}-${i}`}>{line}</li>)}
            </ol>
          ) : (
            <p className="mt-1 text-sm text-rose-300">Empty — solver produced nothing here.</p>
          )}
        </div>
      ))}
    </article>
  );
}

export function IssueScoutPage() {
  const [state, setState] = useState<any>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [starting, setStarting] = useState(false);

  const load = () => {
    api.issueScout()
      .then((r) => { setState(r.scout); setLoadError(''); })
      .catch((e) => {
        if (isAuthError(e)) setLocked(true);
        else setLoadError(e instanceof Error ? e.message : 'Could not load scouted issues.');
      });
  };
  const solving = starting || state?.solveRun?.status === 'running';
  useEffect(() => {
    load();
    // Poll fast (2s) while a solve run is live so the chart moves in
    // real time; slow (60s) otherwise for the 30-min scout refresh.
    const t = setInterval(load, solving ? 2_000 : 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solving]);

  const run = async () => {
    setBusy('scout');
    setStarting(true);
    setActionError('');
    setLocked(false);
    try {
      const r = await api.runIssueScout();
      setState(r.scout);
      if (r.solveRun?.status === 'failed') setActionError(r.solveRun.error ?? 'Solver failed.');
    } catch (e) {
      if (isAuthError(e)) {
        setLocked(true);
        setActionError('Operator locked — unlock in Settings, then press Run scout again.');
      } else {
        setActionError(e instanceof Error ? e.message : 'Run scout failed.');
      }
      load();
    } finally {
      setBusy('');
      setStarting(false);
    }
  };
  const propose = async (url: string) => {
    setBusy(url);
    setActionError('');
    try { await api.proposeSolution(url); load(); }
    catch (e) {
      if (isAuthError(e)) { setLocked(true); setActionError('Operator locked — unlock in Settings first.'); }
      else setActionError(e instanceof Error ? e.message : 'Solver proposal failed.');
    }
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
          disabled={busy === 'scout' || solving}
          className="rounded-full bg-emerald-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
        >
          {busy === 'scout' ? 'Picking + solving…' : solving ? 'Solving live…' : 'Run scout: pick random + solve'}
        </button>
      </header>
      {locked && (
        <p className="text-sm text-amber-300">
          Operator locked — issues above are public, but running the scout and solver proposals need the operator token (unlock in Settings).
        </p>
      )}
      {actionError && (
        <p className="rounded-2xl border border-rose-400/40 bg-rose-400/10 p-3 text-sm text-rose-200">
          {actionError}
        </p>
      )}
      {(starting || state?.solveRun) && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-white">
            Live solving{state?.solveRun ? `: ${state.solveRun.repo}#${state.solveRun.number} — ${state.solveRun.title}` : ': picking a random scouted issue…'}
          </h2>
          <WorkflowChart
            title={state?.solveRun ? `Solver · ${state.solveRun.assignedAgent}` : 'Solver · starting'}
            live={solving}
            nodes={solveNodes(state?.solveRun, starting)}
          />
          {state?.solveRun?.status === 'failed' && (
            <p className="text-sm text-rose-300">Solver failed: {state.solveRun.error}</p>
          )}
          {state?.solveRun?.status === 'done' && (() => {
            const draft = (state.proposals ?? []).find((p: any) => p.issueUrl === state.solveRun.issueUrl);
            return isRealDraft(draft) ? (
              <>
                <p className="text-sm text-emerald-300">
                  Draft proposal ready — nothing was commented or submitted externally. You approve, human submits.
                </p>
                <ProposalCard p={draft} />
              </>
            ) : (
              <p className="text-sm text-rose-300">
                Run finished without a real draft (empty fix/test steps). Not ready — press Run scout to retry.
              </p>
            );
          })()}
        </section>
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
            <ProposalCard key={p.issueUrl} p={p} />
          ))}
        </section>
      )}
    </div>
  );
}
