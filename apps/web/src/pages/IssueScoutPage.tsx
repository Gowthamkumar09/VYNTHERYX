import { useEffect, useState } from 'react';
import { api, isAuthError } from '../lib/api';
import { WorkflowChart, type WorkflowNode } from '../components/WorkflowChart';

/**
 * Issue Scout dashboard: operator Run scout picks a random issue, the
 * solver grounds an exact solution in the real repo files, verifies it,
 * dedupes, then comments directly on the issue (kill switch + rate
 * limit server-side). Manual Approve & comment / Reject are fallbacks.
 */

function solveNodes(run: any, starting: boolean): WorkflowNode[] {
  const stages = run?.stages ?? [
    { key: 'picked', label: 'Pick random issue', status: 'running', detail: 'Refreshing scout and picking one issue at random' },
    { key: 'fetching', label: 'Fetch issue details', status: 'pending', detail: 'Waiting' },
    { key: 'grounding', label: 'Read real repo files', status: 'pending', detail: 'Waiting' },
    { key: 'researching', label: 'Solve exact issue', status: 'pending', detail: 'Waiting' },
    { key: 'verifying', label: 'Verify solution', status: 'pending', detail: 'Waiting' },
    { key: 'approval', label: 'Comment directly', status: 'pending', detail: 'Waiting' },
  ];
  return stages.map((stage: any, i: number) => ({
    id: stage.key,
    title: stage.label,
    subtitle: run?.assignedAgent ?? 'solver-agent',
    status: stage.status === 'done' ? 'done' : stage.status,
    badge: `stage ${i + 1}/${stages.length}`,
    detail: [stage.detail, stage.startedAt ? `started ${new Date(stage.startedAt).toLocaleTimeString()}` : '', stage.finishedAt ? `finished ${new Date(stage.finishedAt).toLocaleTimeString()}` : ''].filter(Boolean).join(' · '),
    dependsOn: i === 0 ? [] : [stages[i - 1].key],
    kind: i === stages.length - 1 ? 'ship' : 'agent',
  }));
}

const PROPOSAL_SECTIONS = [
  ['rootCauseHypotheses', 'Root-cause hypotheses'],
  ['filesToInspect', 'Real files (verified in repo tree)'],
  ['fixPlan', 'Fix plan'],
  ['testPlan', 'Test plan'],
  ['risks', 'Risks'],
] as const;

function isRealDraft(p: any): boolean {
  return !!p && (p.fixPlan?.length ?? 0) >= 2 && (p.testPlan?.length ?? 0) >= 1
    && (p.rootCauseHypotheses?.length ?? 0) >= 1 && String(p.summary ?? '').trim().length >= 40
    && String(p.exactSolution ?? '').trim().length >= 120 && (p.evidence?.length ?? 0) >= 1;
}

function ProposalCard({ p, busy, onApprove, onReject, onCorrection }: { p: any; busy?: string; onApprove?: (url: string) => void; onReject?: (url: string) => void; onCorrection?: (url: string, text?: string) => void }) {
  const [correction, setCorrection] = useState('');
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
          Empty/incomplete or ungrounded draft — rejected, never commented. Press Run scout to retry.
        </p>
      )}
      <p className="mt-2 text-sm text-slate-200">{p.summary}</p>
      {p.exactSolution && (
        <div className="mt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-300">{p.verification?.level === 'exact' ? 'Exact solution (strong-verified)' : 'Proposed direction (not exact-verified)'}</h3>
          <pre className="mt-1 whitespace-pre-wrap rounded-xl bg-slate-950/70 p-3 text-sm text-slate-200">{p.exactSolution}</pre>
        </div>
      )}
      {(p.evidence ?? []).length > 0 && (
        <div className="mt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Evidence from real repo files</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-slate-300">
            {p.evidence.map((e: any, i: number) => <li key={i}><code>{e.path}</code> — {e.detail}</li>)}
          </ul>
        </div>
      )}
      {p.status === 'commented' && p.commentUrl && (
        <p className="mt-3 text-sm text-emerald-300">
          Commented directly: <a href={p.commentUrl} target="_blank" rel="noreferrer noopener noreferrer" className="underline">{p.commentUrl}</a>
        </p>
      )}
      {p.scope && <p className="mt-2 text-xs text-slate-400">Scope: {p.scope}{p.scopeNote ? ` — ${p.scopeNote}` : ''}</p>}
      {(p.acceptanceCriteria ?? []).length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs text-slate-300">
          {p.acceptanceCriteria.map((a: any, i: number) => <li key={i}>{a.addressed ? '✓' : '✗'} {a.criterion} — {a.how}</li>)}
        </ul>
      )}
      {p.correctionCommentUrl && (
        <p className="mt-3 text-sm text-amber-300">Correction posted: <a href={p.correctionCommentUrl} target="_blank" rel="noreferrer noopener noreferrer" className="underline">{p.correctionCommentUrl}</a></p>
      )}
      {p.status === 'commented' && !p.correctionCommentUrl && onCorrection && (
        <div className="mt-3 space-y-2">
          <textarea value={correction} onChange={(e) => setCorrection(e.target.value)} rows={3}
            placeholder={p.issueUrl === 'https://github.com/nat-build-with-oracle/egg-os/issues/7' ? 'Leave empty to post the prepared egg-os correction' : 'Correction text'}
            className="w-full rounded-xl border border-slate-700 bg-slate-950/70 p-2 text-sm text-slate-200" />
          <button type="button" disabled={busy === p.issueUrl} onClick={() => onCorrection(p.issueUrl, correction || undefined)}
            className="rounded-full border border-amber-400/60 px-3 py-1.5 text-xs font-semibold text-amber-200 disabled:opacity-50">
            {busy === p.issueUrl ? 'Posting correction…' : 'Post correction'}
          </button>
        </div>
      )}
      {p.status === 'rejected' && <p className="mt-3 text-sm text-rose-300">Rejected — not commented.</p>}
      {p.commentError && <p className="mt-3 text-sm text-rose-300">Comment error: {p.commentError}</p>}
      {real && p.status !== 'commented' && p.status !== 'rejected' && onApprove && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy === p.issueUrl} onClick={() => onApprove(p.issueUrl)}
            className="rounded-full bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-50">
            {busy === p.issueUrl ? 'Commenting…' : 'Approve & comment now'}
          </button>
          {onReject && (
            <button type="button" disabled={busy === p.issueUrl} onClick={() => onReject(p.issueUrl)}
              className="rounded-full border border-rose-400/50 px-3 py-1.5 text-xs font-semibold text-rose-200 disabled:opacity-50">
              Reject
            </button>
          )}
        </div>
      )}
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
    // Poll fast (1s) while a solve run is live so stages/logs move in
    // real time; slow (60s) otherwise for the 30-min scout refresh.
    const t = setInterval(load, solving ? 1_000 : 60_000);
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
  const approveComment = async (url: string) => {
    if (!window.confirm(`Post this exact solution as a comment on ${url}?`)) return;
    setBusy(url); setActionError('');
    try { const r = await api.approveScoutComment(url); setState(r.scout); }
    catch (e) {
      if (isAuthError(e)) { setLocked(true); setActionError('Operator locked — unlock in Settings first.'); }
      else setActionError(e instanceof Error ? e.message : 'Comment failed.');
      load();
    }
    setBusy('');
  };
  const correction = async (url: string, text?: string) => {
    if (!window.confirm(`Post correction comment on ${url}?`)) return;
    setBusy(url); setActionError('');
    try { const r = await api.postScoutCorrection(url, text); setState(r.scout); }
    catch (e) {
      if (isAuthError(e)) { setLocked(true); setActionError('Operator locked — unlock in Settings first.'); }
      else setActionError(e instanceof Error ? e.message : 'Correction failed.');
      load();
    }
    setBusy('');
  };
  const reject = async (url: string) => {
    setBusy(url); setActionError('');
    try { const r = await api.rejectScoutProposal(url); setState(r.scout); }
    catch (e) { setActionError(e instanceof Error ? e.message : 'Reject failed.'); load(); }
    setBusy('');
  };
  const propose = async (url: string) => {
    setBusy(url);
    setStarting(true);
    setActionError('');
    try {
      // 202 accepted: solve runs server-side, polling shows live stages.
      const r = await api.proposeSolution(url);
      setState(r.scout);
    } catch (e) {
      if (isAuthError(e)) { setLocked(true); setActionError('Operator locked — unlock in Settings first.'); }
      else setActionError(e instanceof Error ? e.message : 'Solver proposal failed.');
      load();
    } finally {
      setBusy('');
      setStarting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Issue Scout</h1>
          <p className="text-sm text-slate-400 mt-1">
            External good-first-issues, scored for quality. Run scout solves one
            from the real repo files, verifies it, then comments the exact
            solution directly (dedupe + rate limit, no spam).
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
          {(state?.solveRun?.logs ?? []).length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Live log {state.solveRun.startedAt ? `· started ${new Date(state.solveRun.startedAt).toLocaleTimeString()}` : ''}
                {state.solveRun.finishedAt ? ` · finished ${new Date(state.solveRun.finishedAt).toLocaleTimeString()}` : solving ? ' · running…' : ''}
              </h3>
              <ol className="mt-2 space-y-1 font-mono text-xs text-slate-300">
                {state.solveRun.logs.map((log: any, i: number) => (
                  <li key={i}>
                    <span className="text-slate-500">{new Date(log.at).toLocaleTimeString()}</span>{' '}
                    <span className="text-emerald-300">[{log.stage}]</span> {log.message}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {state?.solveRun?.status === 'failed' && (
            <p className="text-sm text-rose-300">Solver failed: {state.solveRun.error}</p>
          )}
          {state?.solveRun?.status === 'done' && (() => {
            const draft = (state.proposals ?? []).find((p: any) => p.issueUrl === state.solveRun.issueUrl);
            return isRealDraft(draft) ? (
              <>
                <p className="text-sm text-emerald-300">
                  {draft.status === 'commented'
                    ? 'Exact solution commented directly on the issue.'
                    : 'Exact solution verified; see status below (rate limit / kill switch may hold the comment).'}
                </p>
                <ProposalCard p={draft} busy={busy} onApprove={approveComment} onReject={reject} onCorrection={correction} />
              </>
            ) : (
              <p className="text-sm text-rose-300">
                Run finished without a verified exact solution. Nothing commented — press Run scout to retry.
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
              disabled={busy === issue.url || solving}
              className="mt-3 rounded-full border border-slate-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy === issue.url ? 'Starting solver…' : solving ? 'Solver running…' : 'Solve exact + comment directly'}
            </button>
          </article>
        ))}
        {state && (state.issues ?? []).length === 0 && (
          <p className="text-sm text-slate-400">No scouted issues yet on this instance — the always-on scout runs every 30 min, or unlock operator and press Run scout.</p>
        )}
      </section>
      {(state?.proposals ?? []).length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-white">Solver exact solutions</h2>
          {state.proposals.map((p: any) => (
            <ProposalCard key={p.issueUrl} p={p} busy={busy} onApprove={approveComment} onReject={reject} onCorrection={correction} />
          ))}
        </section>
      )}
    </div>
  );
}
