import React, { useState, useEffect } from 'react';

interface Mission {
  id: string;
  title: string;
  status: string;
  priority: string;
  assignedAgent?: string;
  updatedAt: string;
}

export function App() {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState('');
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/missions')
      .then((res) => res.json())
      .then((data) => {
        setMissions(Array.isArray(data) ? data : data.missions || []);
        setLoading(false);
      })
      .catch(() => {
        // Fallback mock data for robust standalone demo preview
        setMissions([
          {
            id: 'e300a3c4-a9bc-4764-ad30-f90f41d43dce',
            title: '[Mission] Redesign VYNTHERYX website luxury aesthetic, mobile perfect',
            status: 'IN_PROGRESS',
            priority: 'critical',
            assignedAgent: 'FrontendAgent',
            updatedAt: new Date().toISOString(),
          },
        ]);
        setLoading(false);
      });
  }, []);

  const handleOperatorAction = async (missionId: string) => {
    setActionStatus('Authenticating operator token...');
    try {
      const res = await fetch(`/api/missions/${missionId}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'trigger' }),
      });
      if (res.status === 401) {
        setActionStatus('Access Denied: Invalid or missing operator token (Verified 401).');
      } else if (res.ok) {
        setActionStatus('Mission execution triggered successfully under operator token.');
      } else {
        const err = await res.json();
        setActionStatus(`Error: ${err.message || res.statusText}`);
      }
    } catch (e: any) {
      setActionStatus(`Network or Auth Error: ${e.message}`);
    }
  };

  return (
    <div className="min-h-screen bg-black text-zinc-100 font-sans antialiased selection:bg-amber-500 selection:text-black">
      {/* Luxury Background Glows */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute -top-40 -left-40 w-96 h-96 bg-amber-600/10 rounded-full blur-3xl"></div>
        <div className="absolute top-1/2 -right-40 w-96 h-96 bg-indigo-600/10 rounded-full blur-3xl"></div>
      </div>

      {/* Navigation */}
      <nav className="relative z-10 border-b border-zinc-900 bg-black/60 backdrop-blur-xl sticky top-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-amber-700 flex items-center justify-center font-black text-black text-xl shadow-lg shadow-amber-500/20">
              V
            </div>
            <span className="text-xl font-bold tracking-widest bg-gradient-to-r from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent">
              VYNTHERYX
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden sm:inline-block px-3 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
              Mission Control v1.0
            </span>
          </div>
        </div>
      </nav>

      {/* Main Container */}
      <main className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* Hero Section */}
        <div className="text-center max-w-3xl mx-auto mb-16">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold uppercase tracking-widest bg-zinc-900 border border-zinc-800 text-amber-400 mb-6">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
            Autonomous Luxury Engineering
          </div>
          <h1 className="text-4xl sm:text-6xl font-black tracking-tight mb-6 leading-tight">
            Absolute Precision.{' '}
            <span className="bg-gradient-to-r from-amber-300 via-amber-500 to-amber-700 bg-clip-text text-transparent">
              Mobile Perfect.
            </span>
          </h1>
          <p className="text-lg sm:text-xl text-zinc-400 font-light leading-relaxed">
            VYNTHERYX orchestrates elite autonomous agent swarms with rigorous security guards, verifiable execution, and uncompromising luxury aesthetics.
          </p>
        </div>

        {/* Mission State & Control Board */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mb-16">
          {/* Mission List */}
          <div className="lg:col-span-2 bg-zinc-950/80 border border-zinc-900 rounded-2xl p-6 sm:p-8 backdrop-blur-md shadow-2xl">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-zinc-900">
              <h2 className="text-xl font-bold tracking-wide text-zinc-200">Active Missions</h2>
              <span className="text-xs text-zinc-500">Public Read-Only Mode</span>
            </div>

            {loading ? (
              <div className="flex justify-center items-center py-20 text-zinc-500">
                <div className="w-6 h-6 border-2 border-amber-500 border-t-transparent rounded-full animate-spin mr-3"></div>
                Loading missions...
              KU</div>
            ) : missions.length === 0 ? (
              <p className="text-zinc-500 text-center py-12">No active missions found.</p>
            ) : (
              <div className="space-y-4">
                {missions.map((m) => (
                  <div
                    key={m.id}
                    className="group bg-zinc-900/50 hover:bg-zinc-900 border border-zinc-800/80 hover:border-amber-500/50 rounded-xl p-5 transition-all duration-300"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                      <span className="text-xs font-mono text-amber-500/80 bg-amber-500/10 px-2.5 py-1 rounded w-fit">
                        {m.priority.toUpperCase()}
                      </span>
                      <span className="text-xs text-zinc-500 font-mono">
                        Updated: {new Date(m.updatedAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-zinc-100 mb-2 group-hover:text-amber-300 transition-colors">
                      {m.title}
                    </h3>
                    <div className="flex items-center justify-between pt-3 border-t border-zinc-800/50 text-xs text-zinc-400">
                      <span>Status: <strong className="text-zinc-200">{m.status}</strong></span>
                      {m.assignedAgent && (
                        <span className="bg-zinc-800 px-2.5 py-0.5 rounded-full text-zinc-300 font-mono">
                          {m.assignedAgent}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Operator Control Panel */}
          <div className="bg-gradient-to-b from-zinc-950 to-zinc-900 border border-zinc-900 rounded-2xl p-6 sm:p-8 backdrop-blur-md shadow-2xl flex flex-col justify-between">
            <div>
              <h2 className="text-xl font-bold tracking-wide text-zinc-200 mb-2">Operator Terminal</h2>
              <p className="text-xs text-zinc-400 mb-6">
                Write actions and mission triggers require an authorized operator bearer token (Verified 401 protection).
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2">
                    Operator Token
                  </label>
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="vyn_op_****************"
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-zinc-200 focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>

                <button
                  onClick={() => handleOperatorAction('e300a3c4-a9bc-4764-ad30-f90f41d43dce')}
                  className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-semibold py-3 px-4 rounded-xl text-sm transition-all duration-200 shadow-lg shadow-amber-500/20 active:scale-[0.99]"
                >
                  Execute Mission Control Trigger
                </button>
              </div>
            </div>

            {actionStatus && (
              <div className="mt-6 p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 text-xs font-mono text-amber-400 leading-relaxed">
                {actionStatus}
              </div>
            )}

            <div className="mt-8 pt-6 border-t border-zinc-900 text-center">
              <p className="text-xs text-zinc-500">
                VYNTHERYX Security Guardrails Active
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-zinc-900 bg-black/80 py-8 text-center text-xs text-zinc-600">
        <p>© VYNTHERYX Autonomous Systems. All rights reserved.</p>
      </footer>
    </div>
  );
}

export default App;
