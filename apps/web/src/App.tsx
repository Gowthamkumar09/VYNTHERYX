import type { ProviderDTO, WorkspaceDTO } from '@vyntrix/shared';
import { Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type NavSection, VyntrixLogo } from './components/BrandLogo';
import { CommandPalette } from './components/CommandPalette';
import { Sidebar } from './components/Sidebar';
import { api } from './lib/api';
import { AppFactoryLibraryPage } from './pages/AppFactoryLibraryPage';
import { CognitiveEnginePage } from './pages/CognitiveEnginePage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { GithubEcosystemPage } from './pages/GithubEcosystemPage';
import { GlobalIntelligencePage } from './pages/GlobalIntelligencePage';
import { GrowthPublicityPage } from './pages/GrowthPublicityPage';
import { MemoryPage } from './pages/MemoryPage';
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

  const refreshBootstrap = async () => {
    const [wsRes, prvRes] = await Promise.all([
      api.listWorkspaces(),
      api.listProviders(),
    ]);
    setWorkspaces(wsRes.workspaces);
    if (
      wsRes.workspaces.length > 0 &&
      !wsRes.workspaces.some((w) => w.id === activeWorkspaceId)
    ) {
      setActiveWorkspaceId(wsRes.workspaces[0].id);
    }
    setProviders(prvRes.providers);
    setRecommendedModels(prvRes.recommendedModels);
  };

  useEffect(() => {
    void refreshBootstrap();
  }, []);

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
    const { workspace } = await api.createWorkspace({
      name: newWsName.trim(),
      description: newWsDesc.trim(),
    });
    setWorkspaces((prev) => [...prev, workspace]);
    setActiveWorkspaceId(workspace.id);
    setNewWsName('');
    setNewWsDesc('');
    setShowNewWorkspace(false);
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
        hasProvider={providers.length > 0}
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
          <VyntrixLogo size={26} />
          <div className="w-8" />
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto">
          {!activeWorkspaceId ? (
            <div className="h-full flex items-center justify-center text-xs font-mono text-slate-400">
              Initializing VYNTRIX Core...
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
        </main>
      </div>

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
              Create VYNTRIX Workspace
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
