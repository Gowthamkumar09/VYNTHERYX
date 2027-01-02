import { useEffect, useState } from 'react';

type Guide = { title: string; body: string };
type Mission = { id: string; title: string; goal: string; status: string; plan: { agents: string[]; steps: string[]; evidence: string[] } };
const headers = { 'Content-Type': 'application/json', 'X-VYNTHERYX-Public': '1' };

export function PublicLoginGuide({ onClose, initialMode = 'login', onAuthSuccess }: {
  onClose: () => void;
  initialMode?: 'login' | 'register';
  onAuthSuccess?: () => void;
}) {
  const [guide, setGuide] = useState<Guide[]>([]);
  const [user, setUser] = useState<any>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [mode, setMode] = useState<'guest'|'login'|'register'>(initialMode);
  const [email, setEmail] = useState(''); const [name, setName] = useState('');
  const [workspace, setWorkspace] = useState(''); const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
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
    const displayName = name.trim() || workspace.trim();
    const d = mode === 'guest' ? await call('/api/v1/public/guest', {})
      : await call(`/api/v1/public/${mode}`, { email, name: displayName, password });
    if (d) { setUser(d.user); setPassword(''); void loadMissions(); onAuthSuccess?.(); }
  };
  const create = async () => {
    const d = await call('/api/v1/public/missions', { title, goal });
    if (d) { setTitle(''); setGoal(''); void loadMissions(); }
  };

  const isRegister = mode === 'register';
  return <div className="vy-auth-overlay" onClick={onClose}>
    <div className="vy-auth-card" onClick={e => e.stopPropagation()} role="dialog" aria-label={isRegister ? 'Create your workspace' : 'Login to VYNTHERYX'}>
      <button onClick={onClose} className="vy-auth-close" aria-label="Close">✕</button>
      {error && <p className="vy-auth-error">{error}</p>}
      {!user ? <>
        <p className="vy-auth-eyebrow"><span />{isRegister ? 'GET STARTED' : 'ACCOUNT ACCESS'}</p>
        <h2>{isRegister ? <>Create your<br />workspace<i>.</i></> : <>Welcome back<i>.</i></>}</h2>
        <p className="vy-auth-sub">{isRegister
          ? 'Join 25+ autonomous agents and ship proven code. No fake-done.'
          : 'Sign in to your VYNTHERYX workspace to monitor agents, builds and proven code.'}</p>
        <form onSubmit={e => { e.preventDefault(); void auth(); }}>
          {isRegister && <>
            <label>Full name<input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name" autoComplete="name" /></label>
            <label>Workspace name<input value={workspace} onChange={e=>setWorkspace(e.target.value)} placeholder="vyntheryx / your-workspace" /></label>
          </>}
          <label>{isRegister ? 'Work email' : 'Email'}
            <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com" type="email" autoComplete="email" aria-label="Login ID" required />
          </label>
          <label>Password
            <span className="vy-auth-pw">
              <input value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password" type={showPw ? 'text' : 'password'} autoComplete={isRegister ? 'new-password' : 'current-password'} aria-label="Password" required />
              <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'}>{showPw ? 'Hide' : 'Show'}</button>
            </span>
          </label>
          {isRegister && <p className="vy-auth-hint">10+ characters. Do not reuse an important password.</p>}
          <button disabled={busy} type="submit" className="vy-auth-circle">
            {busy ? 'Please wait…' : isRegister ? <>Create account <span aria-hidden="true">→</span></> : <><span aria-hidden="true">→</span> Sign in</>}
          </button>
        </form>
        <p className="vy-auth-switch">
          {isRegister
            ? <>Already have an account? <button onClick={() => setMode('login')}>Log in →</button></>
            : <>New here? <button onClick={() => setMode('register')}>Create workspace →</button></>}
          {' · '}<button onClick={() => { setMode('guest'); }}>Continue as guest</button>
        </p>
        {mode === 'guest' && <button disabled={busy} onClick={auth} className="vy-login-submit vy-auth-guest">Start guided demo</button>}
        <p className="vy-auth-hint">Guided public demo. No operator access, no GitHub writes, no code execution. Free-host account data can reset after restart/redeploy.</p>
      </> : <div className="vy-auth-signed">
        <div className="vy-auth-row"><span>Signed in as <b>{user.name}</b> ({user.kind})</span>
          <button onClick={async()=>{await call('/api/v1/public/session',undefined,'DELETE');setUser(null);setMissions([]);}}>Logout</button></div>
        <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Mission title" />
        <textarea value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Goal: problem, desired result, constraints, test for success" rows={4} />
        <button disabled={busy} onClick={create} className="vy-login-submit">Create guided mission</button>
        {missions.map(m => <article key={m.id} className="vy-auth-mission">
          <div className="vy-auth-row"><h3>{m.title}</h3><span>{m.status}</span></div>
          <p>{m.goal}</p><p>Agents: {m.plan.agents.join(' → ')}</p>
          <ol>{m.plan.steps.map(s=><li key={s}>{s}</li>)}</ol>
          <p>Evidence required: {m.plan.evidence.join(' · ')}</p></article>)}
        <div className="vy-auth-guide">{guide.map(g => <section key={g.title}><h3>{g.title}</h3><p>{g.body}</p></section>)}</div>
      </div>}
    </div>
  </div>;
}
