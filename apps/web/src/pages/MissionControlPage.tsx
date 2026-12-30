import { useEffect, useRef, useState } from 'react';
import { api, isAuthError } from '../lib/api';

interface FeatureStatus {
  id: string;
  name: string;
  enabled: boolean;
  optOutEnv: string;
}
interface MissionTask {
  title: string;
  agent: string;
  priority: string;
  acceptanceCriteria: string[];
}
interface MissionRecord {
  id: string;
  goal: string;
  status: string;
  nextTaskIndex: number;
  executionNote: string;
  issue: { number: number; url: string } | null;
  plan: { tasks: MissionTask[]; summary?: string };
}

const PLAN_STORAGE_KEY = 'vyntheryx:mission-control-plan';

interface PersistedPlan {
  goal: string;
  tasks: MissionTask[];
  summary: string;
  currentId: string;
}

function restoredPlan(): PersistedPlan {
  const empty: PersistedPlan = { goal: '', tasks: [], summary: '', currentId: '' };
  try {
    const raw = window.sessionStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedPlan>;
    return {
      goal: typeof parsed.goal === 'string' ? parsed.goal : '',
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      currentId: typeof parsed.currentId === 'string' ? parsed.currentId : '',
    };
  } catch {
    return empty;
  }
}

/**
 * Mission Control: public visitors see the 10 advanced features and
 * their enabled state. Planning/diagnosis/release drafts are operator
 * controls — the API returns 401 without the operator token and this
 * page shows the locked state instead of pretending.
 */
export function MissionControlPage() {
  const [features, setFeatures] = useState<FeatureStatus[]>([]);
  // Plan state survives a page refresh (sessionStorage): reloading used
  // to wipe the planned mission and its Approve/Reject controls even
  // though the mission itself persisted server-side in the queue.
  const [initialPlan] = useState<PersistedPlan>(restoredPlan);
  const [goal, setGoal] = useState(initialPlan.goal);
  const [tasks, setTasks] = useState<MissionTask[]>(initialPlan.tasks);
  const [summary, setSummary] = useState(initialPlan.summary);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [missions, setMissions] = useState<MissionRecord[]>([]);
  const [currentId, setCurrentId] = useState(initialPlan.currentId);
  const [notice, setNotice] = useState('');
  const restoredFromQueueRef = useRef(false);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        PLAN_STORAGE_KEY,
        JSON.stringify({ goal, tasks, summary, currentId } satisfies PersistedPlan),
      );
    } catch {
      // Non-fatal: the queue restore below still recovers a planned mission.
    }
  }, [goal, tasks, summary, currentId]);

  const refreshMissions = async () => {
    try {
      const res = await api.missions();
      setMissions(res.missions);
      setLocked(false);
      // First load with no restored plan (new tab/session): adopt the
      // latest still-planned mission from the server queue so its
      // Approve/Reject controls are reachable again. Once only, so
      // polling never resurrects a mission the operator moved past.
      if (!restoredFromQueueRef.current) {
        restoredFromQueueRef.current = true;
        if (!currentId) {
          const planned = res.missions.find(
            (m: MissionRecord) => m.status === 'planned',
          );
          if (planned) {
            setCurrentId(planned.id);
            setGoal(planned.goal);
            setTasks(planned.plan.tasks);
            setSummary(planned.plan.summary ?? '');
          }
        }
      }
    } catch (err) {
      if (isAuthError(err)) setLocked(true);
    }
  };

  useEffect(() => {
    api
      .advancedStatus()
      .then((res) => setFeatures(res.features))
      .catch(() => setFeatures([]));
    void refreshMissions();
    // Keep queue status fresh without a manual refresh click.
    const timer = window.setInterval(() => void refreshMissions(), 10_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = async () => {
    if (!goal.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.missionPlan(goal.trim());
      setCurrentId(res.mission.id);
      setNotice('Planned. Approve & Queue to send it to the daily execution engine.');
      setTasks(res.plan.tasks);
      setSummary(res.plan.summary);
      setLocked(false);
    } catch (err) {
      if (isAuthError(err)) setLocked(true);
      else setError(err instanceof Error ? err.message : 'Plan failed');
    } finally {
      setBusy(false);
      void refreshMissions();
    }
  };

  const act = async (id: string, action: 'approve' | 'reject' | 'cancel' | 'retry') => {
    setBusy(true);
    setError('');
    try {
      const res =
        action === 'approve'
          ? await api.missionApprove(id)
          : await api.missionAction(id, action);
      setNotice(
        `Mission ${res.mission.status}. ${res.mission.executionNote ?? ''}`,
      );
      if (res.mission.status !== 'planned') setCurrentId('');
    } catch (err) {
      if (isAuthError(err)) setLocked(true);
      else setError(err instanceof Error ? err.message : 'Mission action failed');
    } finally {
      setBusy(false);
      void refreshMissions();
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <header>
        <h1 className="text-xl font-semibold text-white">Mission Control</h1>
        <p className="text-sm text-slate-400 mt-1">
          Goal → plan → verified tasks. Debate, memory, security scan and
          tests decide what ships; visitors see status only.
        </p>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {features.map((feature) => (
          <div
            key={feature.id}
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-100">
                {feature.name}
              </span>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                  feature.enabled
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-700/40 text-slate-400'
                }`}
              >
                {feature.enabled ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-500 mt-2">
              opt out: {feature.optOutEnv}
            </p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-white">Plan a mission</h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Improve dashboard security and tests"
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500/60"
          />
          <button type="button"
            onClick={plan}
            disabled={busy || !goal.trim()}
            className="rounded-xl bg-cyan-500/90 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 cursor-pointer"
          >
            {busy ? 'Planning…' : 'Plan'}
          </button>
        </div>
        {locked && (
          <p className="text-sm text-amber-300">
            Operator locked — unlock with the operator token to plan missions.
            Public view cannot control anything.
          </p>
        )}
        {error && <p className="text-sm text-rose-300">{error}</p>}
        {summary && <p className="text-sm text-slate-300">{summary}</p>}
        {notice && <p className="text-sm text-emerald-300">{notice}</p>}
        {currentId && tasks.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button type="button"
              onClick={() => act(currentId, 'approve')}
              disabled={busy}
              className="rounded-xl bg-emerald-500/90 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              Approve &amp; Queue
            </button>
            <button type="button"
              onClick={() => act(currentId, 'reject')}
              disabled={busy}
              className="rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              Reject
            </button>
          </div>
        )}
        {tasks.length > 0 && (
          <ol className="space-y-2">
            {tasks.map((task, i) => (
              <li
                key={`${task.title}-${i}`}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-slate-100">
                    {i + 1}. {task.title}
                  </span>
                  <span className="text-[10px] font-mono text-cyan-300">
                    {task.agent}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    {task.priority}
                  </span>
                </div>
                <ul className="mt-1 text-xs text-slate-400 list-disc pl-5">
                  {task.acceptanceCriteria.map((criterion) => (
                    <li key={criterion}>{criterion}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Execution queue</h2>
          <button type="button"
            onClick={() => void refreshMissions()}
            className="rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold px-3 py-1.5 cursor-pointer"
          >
            Refresh
          </button>
        </div>
        {missions.length === 0 && (
          <p className="text-sm text-slate-400">
            No missions yet. Plan one above, then Approve &amp; Queue.
          </p>
        )}
        {missions.map((mission) => (
          <div
            key={mission.id}
            className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-slate-100">{mission.goal}</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300">
                {mission.status}
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                stage {Math.min(mission.nextTaskIndex + 1, mission.plan.tasks.length)}/{mission.plan.tasks.length}
              </span>
              {mission.issue && (
                <a
                  href={mission.issue.url}
                  target="_blank"
                  rel="noreferrer noopener noreferrer"
                  className="text-[11px] text-cyan-300 underline"
                >
                  GitHub issue #{mission.issue.number}
                </a>
              )}
            </div>
            <p className="text-xs text-slate-400">{mission.executionNote}</p>
            <div className="flex flex-wrap gap-2">
              {mission.status === 'planned' && (
                <>
                  <button type="button" onClick={() => act(mission.id, 'approve')} disabled={busy} className="rounded-lg bg-emerald-500/90 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold px-3 py-1.5 cursor-pointer">Approve &amp; Queue</button>
                  <button type="button" onClick={() => act(mission.id, 'reject')} disabled={busy} className="rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold px-3 py-1.5 cursor-pointer">Reject</button>
                </>
              )}
              {(mission.status === 'queued' || mission.status === 'approved') && (
                <>
                  {!mission.issue && (
                    <button type="button" onClick={() => act(mission.id, 'retry')} disabled={busy} className="rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold px-3 py-1.5 cursor-pointer">Retry GitHub bridge</button>
                  )}
                  <button type="button" onClick={() => act(mission.id, 'cancel')} disabled={busy} className="rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold px-3 py-1.5 cursor-pointer">Cancel</button>
                </>
              )}
              {mission.status === 'failed' && (
                <button type="button" onClick={() => act(mission.id, 'retry')} disabled={busy} className="rounded-lg bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold px-3 py-1.5 cursor-pointer">Retry queue</button>
              )}
            </div>
          </div>
        ))}
        <p className="text-[11px] text-slate-500">
          Approved missions run in the daily engine through guardrails, debate,
          security scan and full tests. Public visitors cannot approve anything.
        </p>
      </section>
    </div>
  );
}
