import type { ProviderDTO, WorkspaceDTO } from '@vyntheryx/shared';
import { Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type NavSection, VyntheryxLogo } from './components/BrandLogo';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import {
  api,
  clearApiToken,
  getApiToken,
  isAuthError,
  setApiToken,
  type HealthResponse,
} from './lib/api';
import { AppFactoryLibraryPage } from './pages/AppFactoryLibraryPage';
import { CognitiveEnginePage } from './pages/CognitiveEnginePage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { GithubEcosystemPage } from './pages/GithubEcosystemPage';
import { GlobalIntelligencePage } from './pages/GlobalIntelligencePage';
import { GrowthPublicityPage } from './pages/GrowthPublicityPage';
import { MemoryPage } from './pages/MemoryPage';
import { MissionControlPage } from './pages/MissionControlPage';
import { ObservabilityPage } from './pages/ObservabilityPage';
import { OperationsCenterPage } from './pages/OperationsCenterPage';
import { SettingsVaultPage } from './pages/SettingsVaultPage';
import { ThinkSpacePage } from './pages/ThinkSpacePage';
import { WorkforceMissionsPage } from './pages/WorkforceMissionsPage';

export function App() {
  const [section, setSection] = useState<NavSection>('overview');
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
  // the authenticated API (no/wrong vyntheryx_api_token in this browser)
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

  const refreshBootstrap = async () => {
    setBootstrapStatus('loading');
    setBootstrapError('');
    // Public health first: tells visitors the service/provider state even
    // before they have a token, and wakes a sleeping free host.
    try {
      setHealth(await api.health());
    } catch {
      setHealth(null);
    }
    try {
      const wsRes = await api.listWorkspaces();
      setWorkspaces(wsRes.workspaces);
      setActiveWorkspaceId((current) =>
        wsRes.workspaces.some((w) => w.id === current)
          ? current
          : (wsRes.workspaces[0]?.id ?? ''),
      );
      try {
        const prvRes = await api.listProviders();
        setProviders(prvRes.providers);
        setRecommendedModels(prvRes.recommendedModels);
        setPublicView(false);
        setTokenRejected(false);
      } catch (error) {
        if (!isAuthError(error)) throw error;
        // Visitor: public read-only view, controls stay locked server-side.
        setProviders([]);
        setPublicView(true);
        setTokenRejected(Boolean(getApiToken()));
      }
      setBootstrapStatus('ready');
    } catch (error) {
      if (isAuthError(error)) {
        setTokenRejected(Boolean(getApiToken()));
        setBootstrapStatus('auth');
      } else {
        setBootstrapError(
          error instanceof Error ? error.message : 'Could not reach the VYNTHERYX API.',
        );
        setBootstrapStatus('error');
      }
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
    setApiToken(tokenInput);
    setTokenInput('');
    await refreshBootstrap();
    setShowUnlock(false);
    setSubmittingToken(false);
  };

  const handleClearToken = async () => {
    clearApiToken();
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
        setTokenRejected(Boolean(getApiToken()));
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
    <div className="h-screen w-screen overflow-hidden flex bg-[#07090F] text-slate-100">
      <Sidebar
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
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <header className="lg:hidden h-14 px-4 border-b border-slate-800/80 bg-[#0A0E17] flex items-center justify-between shrink-0">
          <button
            onClick={() => setMobileNavOpen(true)}
            className="p-2 -ml-2 rounded-lg text-slate-300 hover:text-white"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <VyntheryxLogo size={26} />
          <div className="w-8" />
        </header>

        {publicView && bootstrapStatus === 'ready' && (
          <div className="px-4 py-2 border-b border-amber-500/30 bg-amber-500/10 text-xs text-amber-200 flex items-center justify-between gap-3 shrink-0">
            <span>Public read-only view — you can explore, controls are locked.</span>
            <button type="button" onClick={() => setShowUnlock(true)} className="px-3 py-1 rounded-full border border-amber-400/50 cursor-pointer shrink-0">Operator unlock</button>
          </div>
        )}
        <main className="flex-1 min-h-0 overflow-y-auto">
          <ErrorBoundary>
          {bootstrapStatus === 'loading' ? (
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
                    The token saved in this browser was rejected. Paste the
                    current server token, or clear the saved one.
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
                  Saved only in this browser (localStorage), never sent
                  anywhere except this VYNTHERYX server. You only do this once
                  per browser.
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
                      Clear saved token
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
          ) : section === 'overview' ? (
            <CommandCenterPage
              workspaceId={activeWorkspaceId}
              providers={providers}
              onNavigate={setSection}
            />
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
          </ErrorBoundary>
        </main>
      </div>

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
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setSection}
      />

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
