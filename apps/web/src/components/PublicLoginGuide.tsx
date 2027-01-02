import { useEffect, useState } from 'react';

type Guide = { title: string; body: string };
type Mission = { id: string; title: string; goal: string; status: string; plan: { agents: string[]; steps: string[]; evidence: string[] } };
const headers = { 'Content-Type': 'application/json', 'X-VYNTHERYX-Public': '1' };

export function PublicLoginGuide({ onClose }: { onClose: () => void }) {
  const [guide, setGuide] = useState<Guide[]>([]);
  const [user, setUser] = useState<any>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [mode, setMode] = useState<'guest'|'login'|'register'>('login');
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [password, setPassword] = useState('');
  const [title, setTitle] = useState(''); const [goal, setGoal] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);

  const loadMissions = async () => {
    const r = await fetch('/api/v1/public/missions', { credentials: 'same-origin' });
    if (r.ok) setMissions((await r.json()).missions);
  };
  useEffect(() => {
    fetch('/api/v1/public/guide').then(r => r.json()).then(d => setGuide(d.guide || [])).catch(() => {});
    fetch('/api/v1/public/me', { credentials: 'same-origin' }).then(async r => { if (r.ok) { setUser((await r.json()).user); void loadMissions(); } }).catch(() => {});
  }, []);
  const call = async (path: string, body?: any, method = 'POST') => {
    setBusy(true); setError('');
    try {
      const r = await fetch(path, { method, credentials: 'same-origin', headers, body: body ? JSON.stringify(body) : undefined });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Request failed');
      return d;
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); return null; }
    finally { setBusy(false); }
  };
  const auth = async () => {
    const d = mode === 'guest' ? await call('/api/v1/public/guest', {})
      : await call(`/api/v1/public/${mode}`, { email, name, password });
    if (d) { setUser(d.user); setPassword(''); void loadMissions(); }
  };
  const create = async () => {
    const d = await call('/api/v1/public/missions', { title, goal });
    if (d) { setTitle(''); setGoal(''); void loadMissions(); }
  };

  return <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 p-4" onClick={onClose}>
    <div className="mx-auto my-6 w-full max-w-3xl rounded-3xl border border-emerald-400/30 bg-[#0C1018] p-5 text-slate-100" onClick={e => e.stopPropagation()}>
      <div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-bold">Login to VYNTHERYX</h2><p className="text-xs text-slate-400">Guided public demo. No operator access, no GitHub writes, no code execution.</p></div><button onClick={onClose} className="text-slate-400">✕</button></div>
      {error && <p className="mt-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}
      {!user ? <div className="mt-5 space-y-3">
        <div className="flex gap-2">{(['login','register','guest'] as const).map(m => <button key={m} onClick={() => setMode(m)} className={`rounded-full px-4 py-2 text-xs capitalize ${mode===m?'bg-[#00e5a0] text-black font-bold':'border border-slate-700'}`}>{m === 'guest' ? 'Continue as guest' : m}</button>)}</div>
        {mode !== 'guest' && <div className="grid gap-2 sm:grid-cols-2">
          {mode === 'register' && <input value={name} onChange={e=>setName(e.target.value)} placeholder="Name" className="rounded-xl border border-slate-700 bg-black/40 p-3 text-sm"/>}
          <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Login ID (email)" aria-label="Login ID" type="email" autoComplete="email" className="rounded-xl border border-slate-700 bg-black/40 p-3 text-sm"/>
          <input value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" aria-label="Password" type="password" autoComplete={mode==='register'?'new-password':'current-password'} className="rounded-xl border border-slate-700 bg-black/40 p-3 text-sm"/>
        </div>}
        <button disabled={busy} onClick={auth} className="vy-login-submit rounded-xl px-5 py-3 text-sm font-bold disabled:opacity-50">{busy?'Please wait…':mode==='guest'?'Start guided demo':mode==='login'?'Login':'Create account'}</button>
        <p className="text-[11px] text-slate-500">Do not reuse an important password. Free-host account data can reset after restart/redeploy.</p>
      </div> : <div className="mt-5 space-y-4">
        <div className="flex justify-between rounded-2xl border border-slate-700 p-3 text-sm"><span>Signed in as <b>{user.name}</b> ({user.kind})</span><button onClick={async()=>{await call('/api/v1/public/session',undefined,'DELETE');setUser(null);setMissions([]);}} className="text-red-300">Logout</button></div>
        <div className="space-y-2"><input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Mission title" className="w-full rounded-xl border border-slate-700 bg-black/40 p-3 text-sm"/>
        <textarea value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Goal: problem, desired result, constraints, test for success" rows={4} className="w-full rounded-xl border border-slate-700 bg-black/40 p-3 text-sm"/>
        <button disabled={busy} onClick={create} className="rounded-xl bg-[#00e5a0] px-5 py-3 text-sm font-bold text-black disabled:opacity-50">Create guided guided mission</button></div>
        {missions.map(m => <article key={m.id} className="rounded-2xl border border-slate-700 p-4"><div className="flex justify-between gap-3"><h3 className="font-bold">{m.title}</h3><span className="text-xs text-emerald-300">{m.status}</span></div><p className="mt-1 text-sm text-slate-300">{m.goal}</p><p className="mt-2 text-xs text-slate-400">Agents: {m.plan.agents.join(' → ')}</p><ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-slate-300">{m.plan.steps.map(s=><li key={s}>{s}</li>)}</ol><p className="mt-2 text-xs text-amber-200">Evidence required: {m.plan.evidence.join(' · ')}</p></article>)}
      </div>}
      <div className="mt-6 grid gap-3 sm:grid-cols-2">{guide.map(g => <section key={g.title} className="rounded-2xl border border-slate-800 p-4"><h3 className="text-sm font-bold text-emerald-300">{g.title}</h3><p className="mt-1 text-xs leading-5 text-slate-300">{g.body}</p></section>)}</div>
    </div>
  </div>;
}
