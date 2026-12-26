import { useEffect, useState } from 'react';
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

/**
 * Mission Control: public visitors see the 10 advanced features and
 * their enabled state. Planning/diagnosis/release drafts are operator
 * controls — the API returns 401 without the operator token and this
 * page shows the locked state instead of pretending.
 */
export function MissionControlPage() {
  const [features, setFeatures] = useState<FeatureStatus[]>([]);
  const [goal, setGoal] = useState('');
  const [tasks, setTasks] = useState<MissionTask[]>([]);
  const [summary, setSummary] = useState('');
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .advancedStatus()
      .then((res) => setFeatures(res.features))
      .catch(() => setFeatures([]));
  }, []);

  const plan = async () => {
    if (!goal.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.missionPlan(goal.trim());
      setTasks(res.plan.tasks);
      setSummary(res.plan.summary);
      setLocked(false);
    } catch (err) {
      if (isAuthError(err)) setLocked(true);
      else setError(err instanceof Error ? err.message : 'Plan failed');
    } finally {
      setBusy(false);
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
          <button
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
    </div>
  );
}
