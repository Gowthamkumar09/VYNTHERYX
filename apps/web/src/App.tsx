import type { ProviderDTO, WorkspaceDTO } from '@vyntheryx/shared';
import { Menu } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { type NavSection, VyntheryxLogo } from './components/BrandLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { UserHero } from './components/UserHero';
import {
  api,
  clearApiToken,
  hasOperatorSession,
  isAuthError,
  setApiToken,
  type HealthResponse,
} from './lib/api';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { t } from './lib/i18n';

// Speed: only the default Command Center ships in the first bundle. Every
// other page (and the markdown renderer they pull in) loads on first visit.
const PublicLoginGuide = lazy(() => import('./components/PublicLoginGuide').then(m => ({ default: m.PublicLoginGuide })));
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);
const AppFactoryLibraryPage = lazy(() =>
  import('./pages/AppFactoryLibraryPage').then((m) => ({ default: m.AppFactoryLibraryPage })),
);
const CognitiveEnginePage = lazy(() =>
  import('./pages/CognitiveEnginePage').then((m) => ({ default: m.CognitiveEnginePage })),
);
const GithubEcosystemPage = lazy(() =>
  import('./pages/GithubEcosystemPage').then((m) => ({ default: m.GithubEcosystemPage })),
);
const GlobalIntelligencePage = lazy(() =>
  import('./pages/GlobalIntelligencePage').then((m) => ({ default: m.GlobalIntelligencePage })),
);
const GrowthPublicityPage = lazy(() =>
  import('./pages/GrowthPublicityPage').then((m) => ({ default: m.GrowthPublicityPage })),
);
const MemoryPage = lazy(() =>
  import('./pages/MemoryPage').then((m) => ({ default: m.MemoryPage })),
);
const MissionControlPage = lazy(() =>
  import('./pages/MissionControlPage').then((m) => ({ default: m.MissionControlPage })),
);
const IssueScoutPage = lazy(() =>
  import('./pages/IssueScoutPage').then((m) => ({ default: m.IssueScoutPage })),
);
const ObservabilityPage = lazy(() =>
  import('./pages/ObservabilityPage').then((m) => ({ default: m.ObservabilityPage })),
);
const OperationsCenterPage = lazy(() =>
  import('./pages/OperationsCenterPage').then((m) => ({ default: m.OperationsCenterPage })),
);
const SettingsVaultPage = lazy(() =>
  import('./pages/SettingsVaultPage').then((m) => ({ default: m.SettingsVaultPage })),
);
const ThinkSpacePage = lazy(() =>
  import('./pages/ThinkSpacePage').then((m) => ({ default: m.ThinkSpacePage })),
);
const WorkforceMissionsPage = lazy(() =>
  import('./pages/WorkforceMissionsPage').then((m) => ({ default: m.WorkforceMissionsPage })),
);

const SECTION_STORAGE_KEY = 'vyntheryx:section';
const NAV_SECTIONS: NavSection[] = [
  'overview',
  'global_intel',
  'cognitive',
  'thinkspace',
  'create_app',
  'library',
  'workforce',
  'missions',
  'mission_control',
  'observability',
  'issue_scout',
  'automation',
  'bugs',
  'github',
  'ecosystem',
  'deployment',
  'history',
  'growth',
  'memory',
  'settings',
];

function restoredSection(): NavSection {
  try {
    const saved = window.sessionStorage.getItem(SECTION_STORAGE_KEY);
    if (saved && NAV_SECTIONS.includes(saved as NavSection)) {
      return saved as NavSection;
    }
  } catch {
    // Storage unavailable (private mode etc.): fall back to overview.
  }
  return 'overview';
}

export function App() {
  // Restore the section across refresh so reloading mid-mission returns
  // to the same page instead of throwing the operator back to overview.
  const [section, setSection] = useState<NavSection>(restoredSection);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SECTION_STORAGE_KEY, section);
    } catch {
      // Non-fatal: refresh simply lands on overview again.
    }
  }, [section]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [providers, setProviders] = useState<ProviderDTO[]>([]);
  const [recommendedModels, setRecommendedModels] = useState<
    Record<string, string[]>
  >({});

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showNewWorkspace, setShowNewWorkspace] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');

  const [swarmPrefill, setSwarmPrefill] = useState<{
    goal: string;
    thinkspaceId: string;
  } | null>(null);
  const [appFactoryPrefill, setAppFactoryPrefill] = useState<{
    prompt: string;
    labId?: string;
  } | null>(null);

  // Bootstrap lifecycle: never sit on "Initializing…" forever. A 401 from
  // the authenticated API (no operator session cookie)
  // lands on the token prompt; other failures land on a retry panel.
  const [bootstrapStatus, setBootstrapStatus] = useState<
    'loading' | 'ready' | 'auth' | 'error'
  >('loading');
  const [bootstrapError, setBootstrapError] = useState('');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [tokenRejected, setTokenRejected] = useState(false);
  const [submittingToken, setSubmittingToken] = useState(false);
  const [publicView, setPublicView] = useState(false);
  const [showUnlock, setShowUnlock] = useState(false);
  const [showPublicGuide, setShowPublicGuide] = useState(false);
  const [authMode, setAuthMode] = useState<'login'|'register'>('login');

  const refreshBootstrap = async () => {
    setBootstrapStatus('loading');
    setBootstrapError('');
    // Speed: health + workspaces + providers in parallel (was 3 sequential
    // round-trips). Public health tells visitors provider state and wakes a
    // sleeping free host; providers 401 simply means public read-only view.
    const [healthRes, wsRes, prvRes] = await Promise.allSettled([
      api.health(),
      api.listWorkspaces(),
      api.listProviders(),
    ]);
    setHealth(healthRes.status === 'fulfilled' ? healthRes.value : null);
    if (wsRes.status === 'rejected') {
      const error: unknown = wsRes.reason;
      if (isAuthError(error)) {
        setTokenRejected(hasOperatorSession());
        setBootstrapStatus('auth');
      } else {
        setBootstrapError(
          error instanceof Error ? error.message : 'Could not reach the VYNTHERYX API.',
        );
        setBootstrapStatus('error');
      }
      return;
    }
    setWorkspaces(wsRes.value.workspaces);
    setActiveWorkspaceId((current) =>
      wsRes.value.workspaces.some((w) => w.id === current)
        ? current
        : (wsRes.value.workspaces[0]?.id ?? ''),
    );
    if (prvRes.status === 'fulfilled') {
      setProviders(prvRes.value.providers);
      setRecommendedModels(prvRes.value.recommendedModels);
      setPublicView(false);
      setTokenRejected(false);
      setBootstrapStatus('ready');
    } else if (isAuthError(prvRes.reason)) {
      // Visitor: public read-only view, controls stay locked server-side.
      setProviders([]);
      setPublicView(true);
      setTokenRejected(hasOperatorSession());
      setBootstrapStatus('ready');
    } else {
      const error: unknown = prvRes.reason;
      setBootstrapError(
        error instanceof Error ? error.message : 'Could not reach the VYNTHERYX API.',
      );
      setBootstrapStatus('error');
    }
  };

  useEffect(() => {
    void refreshBootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmitToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSubmittingToken(true);
    const ok = await setApiToken(tokenInput);
    setTokenInput('');
    setTokenRejected(!ok);
    await refreshBootstrap();
    setShowUnlock(false);
    setSubmittingToken(false);
  };

  const handleClearToken = async () => {
    await clearApiToken();
    setTokenRejected(false);
    await refreshBootstrap();
  };

  // Provider truth comes from public health when the authenticated
  // provider list is unavailable (e.g. visitor without a token).
  const hasProvider = providers.length > 0 || Boolean(health?.hasConfiguredProvider);
  const providerStatus: 'ready' | 'unset' | 'unknown' = hasProvider
    ? 'ready'
    : health
      ? 'unset'
      : 'unknown';

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    try {
      const { workspace } = await api.createWorkspace({
        name: newWsName.trim(),
        description: newWsDesc.trim(),
      });
      setWorkspaces((prev) => [...prev, workspace]);
      setActiveWorkspaceId(workspace.id);
      setNewWsName('');
      setNewWsDesc('');
      setShowNewWorkspace(false);
      setBootstrapStatus('ready');
    } catch (error) {
      setShowNewWorkspace(false);
      if (isAuthError(error)) {
        setTokenRejected(hasOperatorSession());
        setPublicView(true);
        setShowUnlock(true);
      } else {
        setBootstrapError(
          error instanceof Error ? error.message : 'Could not create the workspace.',
        );
        setBootstrapStatus('error');
      }
    }
  };

  return (
    <div data-section={section} className="h-screen w-full max-w-full overflow-hidden flex flex-col bg-white text-black">
      {/* Keyboard/screen-reader skip link (a11y #99): visually hidden
          until focused, jumps past the sidebar navigation. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-2 focus:rounded-lg focus:bg-[#00e5a0] focus:text-black focus:text-sm focus:font-semibold"
      >
        {t('skipToMain')}
      </a>
      {section !== 'overview' && (<header className="vy-topnav">
        <button type="button" className="lg:hidden p-2 -ml-2" onClick={() => setMobileNavOpen(true)} aria-label="Open menu"><Menu className="w-5 h-5" /></button>
        <button type="button" onClick={() => setSection('overview')} aria-label="VYNTHERYX home" className="vy-home-logo bg-transparent border-0 cursor-pointer p-0"><VyntheryxLogo size={28} /></button>
        <nav aria-label="Primary" className="vy-pillnav">
          <button type="button" onClick={() => setSection('overview')}>Platform</button>
          <button type="button" onClick={() => setSection('workforce')}>Agents</button>
          <a href="/about.html">About</a>
          <a href="/features.html">Insights</a>
          <a href="https://github.com/Gowthamkumar09/VYNTHERYX" target="_blank" rel="noreferrer">Contact</a>
        </nav>
        <button type="button" className="vy-signin" onClick={() => { setAuthMode('login'); setShowPublicGuide(true); }}>Login</button>
        <button type="button" className="vy-getstarted" onClick={() => { setAuthMode('register'); setShowPublicGuide(true); }}>Get Started <span aria-hidden="true">→</span></button>
      </header>)}
      <div className="flex flex-1 min-h-0 w-full">
      {section !== 'overview' && (<Sidebar
        activeSection={section}
        onSelectSection={setSection}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={setActiveWorkspaceId}
        onCreateWorkspace={() => setShowNewWorkspace(true)}
        hasProvider={hasProvider}
        providerStatus={providerStatus}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />)}

      <div className="flex-1 flex flex-col min-w-0 min-h-0">

        {section !== 'overview' && publicView && bootstrapStatus === 'ready' && (
          <div className="px-4 py-2 border-b border-slate-200 bg-white text-xs text-slate-500 flex items-center justify-between gap-3 shrink-0">
            <span>Public read-only view — login or guest demo with guided missions. Operator controls stay locked.</span>
            <span className="flex gap-2 shrink-0"><button type="button" onClick={() => setShowPublicGuide(true)} className="px-3 py-1 rounded-full bg-[#00e5a0] text-black font-bold cursor-pointer">Login / Guide</button><button type="button" onClick={() => setShowUnlock(true)} className="px-3 py-1 rounded-full border border-slate-300 cursor-pointer">Operator unlock</button></span>
          </div>
        )}
        <main id="main-content" tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto">
          <ErrorBoundary>
          <Suspense fallback={<div className="h-full flex items-center justify-center text-xs font-mono text-slate-400 p-6">Loading section…</div>}>
          {section === 'overview' ? (
            <UserHero onPlatform={() => setSection('missions')} />
          ) : bootstrapStatus === 'loading' ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-xs font-mono text-slate-400 p-6 text-center">
              <span>Initializing VYNTHERYX Core...</span>
              <span className="text-[11px] text-slate-500">
                First load on a free host can take up to a minute while the
                server wakes up.
              </span>
            </div>
          ) : bootstrapStatus === 'auth' ? (
            <div className="h-full flex items-center justify-center p-6">
              <form
                onSubmit={handleSubmitToken}
                className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3"
              >
                <h2 className="font-display text-base font-semibold text-white">
                  Operator access required
                </h2>
                <p className="text-xs text-slate-400">
                  {health?.hasConfiguredProvider
                    ? 'VYNTHERYX is online and its AI provider is configured. '
                    : 'VYNTHERYX is online. '}
                  The control centre is locked behind the operator token
                  (<span className="font-mono">VYNTHERYX_API_TOKEN</span>) set
                  on the server. Visitors without the token can see this demo
                  shell, but workspace data stays private.
                </p>
                {tokenRejected && (
                  <p className="text-xs text-red-300">
                    That token was rejected. Paste the current server token.
                  </p>
                )}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste VYNTHERYX_API_TOKEN"
                  className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
                />
                <p className="text-[11px] text-slate-500">
                  Exchanged for an httpOnly session cookie on this server —
                  never stored where page scripts can read it.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={submittingToken || !tokenInput.trim()}
                    className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {submittingToken ? 'Checking…' : 'Unlock VYNTHERYX'}
                  </button>
                  {tokenRejected && (
                    <button
                      type="button"
                      onClick={() => void handleClearToken()}
                      className="px-4 py-2 rounded-xl border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      Clear session
                    </button>
                  )}
                </div>
              </form>
            </div>
          ) : bootstrapStatus === 'error' ? (
            <div className="h-full flex items-center justify-center p-6">
              <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-[#0C1018] p-5 space-y-3">
                <h2 className="font-display text-base font-semibold text-white">
                  Could not load VYNTHERYX
                </h2>
                <p className="text-xs font-mono text-red-300 break-words">
                  {bootstrapError}
                </p>
                <button
                  type="button"
                  onClick={() => void refreshBootstrap()}
                  className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            </div>
          ) : !activeWorkspaceId ? (
            <div className="h-full flex items-center justify-center p-6">
              <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3">
                <h2 className="font-display text-base font-semibold text-white">
                  No workspace yet
                </h2>
                <p className="text-xs text-slate-400">
                  You are connected, but this server has no workspace. Create
                  the first one to open the control centre.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewWorkspace(true)}
                  className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
                >
                  Create workspace
                </button>
              </div>
            </div>
          ) : section === 'global_intel' ? (
            <GlobalIntelligencePage
              workspaceId={activeWorkspaceId}
              onNavigate={setSection}
            />
          ) : section === 'cognitive' ? (
            <CognitiveEnginePage
              workspaceId={activeWorkspaceId}
              providers={providers}
              onNavigate={setSection}
            />
          ) : section === 'thinkspace' ? (
            <ThinkSpacePage
              workspaceId={activeWorkspaceId}
              providers={providers}
              onNavigate={setSection}
              onLaunchSwarmFromCanvas={(goal, thinkspaceId) => {
                setSwarmPrefill({ goal, thinkspaceId });
                setSection('missions');
              }}
              onConvertIdeaToProject={(prompt, labId) => {
                setAppFactoryPrefill({ prompt, labId });
                setSection('create_app');
              }}
            />
          ) : section === 'create_app' ||
            section === 'library' ||
            section === 'deployment' ? (
            <AppFactoryLibraryPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              mode={
                section === 'create_app'
                  ? 'create'
                  : section === 'deployment'
                    ? 'deployment'
                    : 'library'
              }
              prefillPrompt={appFactoryPrefill?.prompt}
              prefillLabId={appFactoryPrefill?.labId}
              onClearPrefill={() => setAppFactoryPrefill(null)}
              onNavigate={setSection}
            />
          ) : section === 'workforce' || section === 'missions' ? (
            <WorkforceMissionsPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              view={section}
              prefillGoal={swarmPrefill?.goal}
              prefillThinkSpaceId={swarmPrefill?.thinkspaceId}
              onClearPrefill={() => setSwarmPrefill(null)}
              onNavigate={setSection}
            />
          ) : section === 'mission_control' ? (
            <MissionControlPage />
          ) : section === 'issue_scout' ? (
            <IssueScoutPage />
          ) : section === 'observability' ? (
            <ObservabilityPage />
          ) : section === 'ecosystem' ? (
            <GithubEcosystemPage
              workspaceId={activeWorkspaceId}
              onNavigate={setSection}
            />
          ) : section === 'automation' ||
            section === 'bugs' ||
            section === 'github' ||
            section === 'history' ? (
            <OperationsCenterPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              view={section}
              onNavigate={setSection}
            />
          ) : section === 'growth' ? (
            <GrowthPublicityPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              onNavigate={setSection}
            />
          ) : section === 'memory' ? (
            <MemoryPage workspaceId={activeWorkspaceId} />
          ) : (
            <SettingsVaultPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              recommendedModels={recommendedModels}
              onRefresh={refreshBootstrap}
            />
          )}
          </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      </div>
      {showPublicGuide && <Suspense fallback={null}><PublicLoginGuide initialMode={authMode} onClose={() => setShowPublicGuide(false)} onAuthSuccess={() => { setShowPublicGuide(false); setSection('missions'); window.setTimeout(() => setSection('overview'), 3000); }} /></Suspense>}
      {showUnlock && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" onClick={() => setShowUnlock(false)}>
          <form onSubmit={handleSubmitToken} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3">
            <h3 className="font-display text-base font-semibold text-white">Operator unlock</h3>
            <p className="text-xs text-slate-400">Visitors stay read-only. Paste the operator token only on your own device to control VYNTHERYX.</p>
            {tokenRejected && <p className="text-xs text-red-300">Saved token was rejected.</p>}
            <input type="password" autoComplete="current-password" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} placeholder="Paste VYNTHERYX_API_TOKEN" className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowUnlock(false)} className="px-3 py-2 text-xs text-slate-400 cursor-pointer">Cancel</button>
              <button type="submit" disabled={submittingToken || !tokenInput.trim()} className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50">{submittingToken ? 'Checking…' : 'Unlock'}</button>
            </div>
          </form>
        </div>
      )}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            onNavigate={setSection}
          />
        </Suspense>
      )}

      {showNewWorkspace && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setShowNewWorkspace(false)}
        >
          <form
            onSubmit={handleCreateWorkspace}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0C1018] p-5 space-y-3"
          >
            <h3 className="font-display text-base font-semibold text-white">
              Create VYNTHERYX Workspace
            </h3>
            <input
              required
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="Workspace name"
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={3}
              value={newWsDesc}
              onChange={(e) => setNewWsDesc(e.target.value)}
              placeholder="Workspace purpose..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-xs text-white"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowNewWorkspace(false)}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Create Workspace
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default App;
