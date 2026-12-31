import type {
  AppCategory,
  DeploymentTargetDTO,
  GeneratedApplicationDTO,
  ProviderDTO,
  SupportedLanguage,
} from '@vyntheryx/shared';
import {
  AppWindow,
  Bug,
  Code2,
  ExternalLink,
  FileText,
  GitCommit,
  Hammer,
  Loader2,
  Play,
  Rocket,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { MarkdownView } from '../components/MarkdownView';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface AppFactoryLibraryPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  mode: 'create' | 'library' | 'deployment';
  prefillPrompt?: string;
  prefillLabId?: string;
  onClearPrefill?: () => void;
  onNavigate: (s: NavSection) => void;
}

const APP_CATEGORIES: AppCategory[] = [
  'AI Application',
  'SaaS Platform',
  'Business Application',
  'Productivity Tool',
  'Developer Tool',
  'Education Platform',
  'E-Commerce',
  'Finance Application',
  'Automation Platform',
  'Data Analytics',
  'AI/ML Application',
];

export function AppFactoryLibraryPage({
  workspaceId,
  providers,
  mode,
  prefillPrompt,
  prefillLabId,
  onClearPrefill,
  onNavigate,
}: AppFactoryLibraryPageProps) {
  const [apps, setApps] = useState<GeneratedApplicationDTO[]>([]);
  const [selectedApp, setSelectedApp] =
    useState<GeneratedApplicationDTO | null>(null);
  const [files, setFiles] = useState<Array<{ path: string; size: number }>>([]);
  const [activeFilePath, setActiveFilePath] = useState('');
  const [activeFileContent, setActiveFileContent] = useState('');
  const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
  const [inspectorTab, setInspectorTab] = useState<
    'preview' | 'source' | 'readme' | 'logs'
  >('readme');

  // Create form state
  const [prompt, setPrompt] = useState('');
  const [appName, setAppName] = useState('');
  const [category, setCategory] = useState<AppCategory>('SaaS Platform');
  const [language, setLanguage] = useState<SupportedLanguage>('auto');
  const [autoStartPreview, setAutoStartPreview] = useState(true);
  const [generating, setGenerating] = useState(false);

  const [deployOverview, setDeployOverview] = useState<{
    providers: Array<{
      provider: DeploymentTargetDTO['provider'];
      configured: boolean;
      requiredConfig: string;
      note: string;
    }>;
    targets: DeploymentTargetDTO[];
    applications: Array<{
      id: string;
      name: string;
      slug: string;
      language: string;
      deployable: boolean;
      reason: string;
    }>;
  } | null>(null);

  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);

  useEffect(() => {
    if (prefillPrompt) {
      setPrompt(prefillPrompt);
    }
  }, [prefillPrompt]);

  const loadApps = async (selectId?: string) => {
    const [res, dep] = await Promise.all([
      api.listApplications(workspaceId),
      mode === 'deployment'
        ? api.getDeploymentOverview(workspaceId).catch(() => null)
        : Promise.resolve(null),
    ]);
    setApps(res.applications);
    if (dep) {
      setDeployOverview({ providers: dep.providers, targets: dep.targets, applications: dep.applications ?? [] });
    }
    const target =
      (selectId && res.applications.find((a) => a.id === selectId)) ||
      (selectedApp && res.applications.find((a) => a.id === selectedApp.id)) ||
      res.applications[0] ||
      null;
    setSelectedApp(target);
  };

  useEffect(() => {
    setSelectedApp(null);
    void loadApps();
  }, [workspaceId]);

  useEffect(() => {
    if (!selectedApp) {
      setFiles([]);
      setRuntimeLogs([]);
      return;
    }
    api
      .getApplication(selectedApp.id)
      .then((res) => {
        setFiles(res.files);
        setRuntimeLogs(res.logs);
        if (res.files.length > 0) {
          const first =
            res.files.find((f) => f.path === 'server.mjs')?.path ||
            res.files[0].path;
          setActiveFilePath(first);
          void api
            .readApplicationFile(selectedApp.id, first)
            .then((fr) => setActiveFileContent(fr.content))
            .catch((err) => console.warn('application file read failed', err));
        }
      })
      .catch((err) => console.warn('application load failed', err));
  }, [selectedApp?.id]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || generating) return;
    setErrorMsg(null);
    setActionBanner(null);
    setGenerating(true);
    try {
      const { application } = await api.createApplication({
        workspaceId,
        prompt: prompt.trim(),
        appName: appName.trim() || undefined,
        category,
        language,
        autoStartPreview,
        thinkspaceLabId: prefillLabId,
      });
      setPrompt('');
      setAppName('');
      onClearPrefill?.();
      await loadApps(application.id);
      setActionBanner(
        `Generated "${application.name}" at ${application.rootPath} (build=${application.buildStatus}, tests=${application.testStatus}).`,
      );
      if (mode === 'create') {
        onNavigate('library');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleStart = async (id: string) => {
    setBusyAppId(id);
    setErrorMsg(null);
    try {
      const res = await api.startApplication(id);
      setRuntimeLogs(res.logs);
      await loadApps(id);
      setInspectorTab('preview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleStop = async (id: string) => {
    setBusyAppId(id);
    try {
      await api.stopApplication(id);
      await loadApps(id);
    } finally {
      setBusyAppId(null);
    }
  };

  const handleScan = async (id: string) => {
    setBusyAppId(id);
    setActionBanner(null);
    try {
      const { scan } = await api.scanApplication(id);
      await loadApps(id);
      setActionBanner(
        `Scan complete: build=${scan.buildOk ? 'PASS' : 'FAIL'}, tests=${scan.testOk ? 'PASS' : 'FAIL'}, bugs detected=${scan.bugsDetected.length}.`,
      );
    } finally {
      setBusyAppId(null);
    }
  };

  const handleCommit = async (id: string) => {
    setBusyAppId(id);
    setErrorMsg(null);
    setActionBanner(null);
    try {
      const { result } = await api.commitApplicationToGithub(
        id,
        workspaceId,
        false,
      );
      await loadApps(id);
      setActionBanner(result.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleDeploy = async (id: string) => {
    setBusyAppId(id);
    setErrorMsg(null);
    setActionBanner(null);
    try {
      const { result } = await api.deployApplication(id);
      await loadApps(id);
      setActionBanner(result.message);
    } finally {
      setBusyAppId(null);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteApplication(id);
    if (selectedApp?.id === id) setSelectedApp(null);
    await loadApps();
  };

  const selectFile = async (filePath: string) => {
    if (!selectedApp) return;
    setActiveFilePath(filePath);
    const res = await api.readApplicationFile(selectedApp.id, filePath);
    setActiveFileContent(res.content);
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            {mode === 'create'
              ? 'Autonomous Application Factory'
              : mode === 'deployment'
                ? 'Deployment Center & Isolated Runtimes'
                : 'VYNTHERYX Application Library'}
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {mode === 'create'
              ? 'Transform product specifications into runnable full-stack Node.js + SQLite applications with automated tests and live local execution.'
              : mode === 'deployment'
                ? 'Start isolated runtime previews on dedicated localhost ports, verify /health endpoints, or trigger configured deploy webhooks.'
                : 'Inspect generated source code, automated test logs, bug reports, GitHub commits, and live application previews.'}
          </p>
        </div>
      </div>

      {providers.length === 0 && (
        <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
      )}

      {(errorMsg || actionBanner) && (
        <div
          className={`rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
            errorMsg
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg || actionBanner}</span>
        </div>
      )}

      {/* Multi-Provider Deployment Adapters (deployment mode) */}
      {mode === 'deployment' && deployOverview && (
        <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white">
              Cloud & Isolated Deployment Adapters
            </h2>
            <span className="text-[11px] font-mono text-slate-400">
              Never fabricates URLs — requires configured webhooks or live /health probe
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
            {deployOverview.providers.map((p) => (
              <div
                key={p.provider}
                className="rounded-xl bg-[#07090F] border border-slate-800 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-white">
                    {p.provider}
                  </span>
                  <StatusBadge
                    status={p.configured ? 'ready' : 'cancelled'}
                    size="xs"
                  />
                </div>
                <div className="text-[10px] text-slate-400">{p.note}</div>
                {!p.configured && (
                  <div className="text-[10px] font-mono text-amber-300">
                    Needs: {p.requiredConfig}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}


      {/* Real deployment targets + honest deployability (deployment mode) */}
      {mode === 'deployment' && deployOverview && (
        <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-white">
              Deployment Targets ({deployOverview.targets.length})
            </h2>
            <span className="text-[11px] font-mono text-slate-400">
              {deployOverview.applications.filter((a) => a.deployable).length} of{' '}
              {deployOverview.applications.length} applications deployable now
            </span>
          </div>
          {deployOverview.targets.length === 0 ? (
            <p className="text-xs text-slate-400">
              No deployment targets yet. Targets appear only from a real deploy
              (verified local preview, configured webhook, or this platform
              running on Render) — never fabricated.
            </p>
          ) : (
            <div className="space-y-2">
              {deployOverview.targets.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl bg-[#07090F] border border-slate-800 p-3 flex flex-wrap items-center gap-2 text-xs"
                >
                  <span className="font-semibold text-white">
                    {t.applicationId === 'vyntheryx-platform'
                      ? 'VYNTHERYX platform'
                      : (apps.find((a) => a.id === t.applicationId)?.name ??
                        t.applicationId)}
                  </span>
                  <span className="font-mono text-slate-400">{t.provider}</span>
                  <StatusBadge status={t.status} size="xs" />
                  {t.liveUrl && (
                    <a
                      href={t.liveUrl}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      className="text-cyan-400 hover:underline font-mono inline-flex items-center gap-1"
                    >
                      {t.liveUrl}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <span className="w-full text-[10px] text-slate-500">{t.note}</span>
                </div>
              ))}
            </div>
          )}
          {deployOverview.applications.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Application deployability
              </div>
              {deployOverview.applications.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-baseline gap-x-2 text-[11px]"
                >
                  <span className="text-slate-200">{a.name}</span>
                  <span className="font-mono text-slate-500">
                    applications/{a.slug} · {a.language}
                  </span>
                  <StatusBadge
                    status={a.deployable ? 'ready' : 'cancelled'}
                    size="xs"
                  />
                  <span className="text-slate-500">{a.reason}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Factory Form (always visible in create mode) */}
      {mode === 'create' && (
        <form
          onSubmit={handleGenerate}
          className="rounded-2xl border border-cyan-500/30 bg-[#0C1018] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Target Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="auto">Auto-Select (Cognitive Engine)</option>
                <option value="nodejs">Node.js 24 + SQLite + Web UI</option>
                <option value="python">Python 3.11 + unittest</option>
                <option value="c">C11 + GCC</option>
                <option value="cpp">C++17 + G++</option>
                <option value="java">Java 24 + JDK</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Application Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AppCategory)}
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              >
                {APP_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Custom App Name (Optional)
              </label>
              <input
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder="Auto-named if left blank"
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              What should VYNTHERYX design, build, test, and run?
            </label>
            <textarea
              required
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder='e.g. "Build an AI-powered financial management platform with multi-account expense tracking, monthly budget alerts, SQLite persistence, and analytical summaries."'
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 p-3 text-sm text-white placeholder:text-slate-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoStartPreview}
                onChange={(e) => setAutoStartPreview(e.target.checked)}
                className="accent-cyan-400"
              />
              Start isolated local preview immediately if build & tests pass
            </label>
            <button
              type="submit"
              disabled={generating || !prompt.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-slate-950 text-xs font-semibold hover:brightness-110 disabled:opacity-40 cursor-pointer"
            >
              {generating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Hammer className="w-4 h-4" />
              )}
              {generating
                ? 'Architecting, Building & Testing...'
                : 'Generate & Verify Application'}
            </button>
          </div>
        </form>
      )}

      {/* Library & Deployment Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* App List */}
        <div className="lg:col-span-5 space-y-3">
          {apps.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
              <AppWindow className="w-7 h-7 text-slate-500 mx-auto" />
              <div className="text-sm font-medium text-slate-300">
                No generated applications yet
              </div>
              <p className="text-xs text-slate-500">
                Use Create Application or trigger the Automation Center to generate your first tested application.
              </p>
              <button type="button"
                onClick={() => onNavigate('create_app')}
                className="mt-2 px-3.5 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Create First App
              </button>
            </div>
          ) : (
            apps.map((app) => (
              <div
                key={app.id}
                onClick={() => setSelectedApp(app)}
                className={`rounded-2xl border p-4 space-y-2.5 cursor-pointer transition ${
                  selectedApp?.id === app.id
                    ? 'border-cyan-500/50 bg-[#0E1624]'
                    : 'border-slate-800 bg-[#0C1018] hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display text-sm font-bold text-white">
                      {app.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      applications/{app.slug} · <span className="text-cyan-300">{app.language || 'nodejs'}</span> · {app.category}
                    </div>
                  </div>
                  <button type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDelete(app.id);
                    }}
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="Remove from library"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-xs text-slate-300 line-clamp-2">
                  {app.description}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="font-mono text-slate-400">Build:</span>
                  <StatusBadge status={app.buildStatus} size="xs" />
                  <span className="font-mono text-slate-400 ml-1">Tests:</span>
                  <StatusBadge status={app.testStatus} size="xs" />
                  <span className="font-mono text-slate-400 ml-1">Runtime:</span>
                  <StatusBadge status={app.deploymentStatus} size="xs" />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 text-[10px] font-mono text-slate-500">
                  <span>Bugs: {app.openBugCount} open / {app.bugCount} total</span>
                  {app.latestCommitSha && <span>· Commit: {app.latestCommitSha}</span>}
                  {app.previewUrl && (
                    <a
                      href={app.previewUrl}
                      target="_blank"
                      rel="noreferrer noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-cyan-400 hover:underline inline-flex items-center gap-1 ml-auto"
                    >
                      {app.previewUrl}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Selected Application Detail Workbench */}
        <div className="lg:col-span-7">
          {!selectedApp ? (
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-12 text-center text-xs text-slate-500">
              Select an application to inspect source files, README, test logs, run isolated previews, or commit to GitHub.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] overflow-hidden flex flex-col">
              {/* Action Toolbar */}
              <div className="p-4 border-b border-slate-800 flex flex-wrap items-center gap-2">
                <div className="mr-auto">
                  <div className="font-display text-base font-bold text-white">
                    {selectedApp.name}
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {selectedApp.techStack.join(' · ')}
                  </div>
                </div>

                {selectedApp.deploymentStatus === 'running_local' ? (
                  <button type="button"
                    disabled={busyAppId === selectedApp.id}
                    onClick={() => void handleStop(selectedApp.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-medium cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop Preview
                  </button>
                ) : (
                  <button type="button"
                    disabled={busyAppId === selectedApp.id}
                    onClick={() => void handleStart(selectedApp.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs font-medium cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run Preview
                  </button>
                )}

                <button type="button"
                  disabled={busyAppId === selectedApp.id}
                  onClick={() => void handleScan(selectedApp.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 text-xs hover:border-amber-500/50 cursor-pointer"
                >
                  <Bug className="w-3.5 h-3.5 text-amber-400" />
                  Bug Scan
                </button>

                <button type="button"
                  disabled={busyAppId === selectedApp.id}
                  onClick={() => void handleCommit(selectedApp.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 text-xs hover:border-cyan-500/50 cursor-pointer"
                >
                  <GitCommit className="w-3.5 h-3.5 text-cyan-400" />
                  Commit
                </button>

                <button type="button"
                  disabled={busyAppId === selectedApp.id}
                  onClick={() => void handleDeploy(selectedApp.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 text-xs hover:border-violet-500/50 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5 text-violet-400" />
                  Deploy Hook
                </button>
              </div>

              {/* Inspector Tabs */}
              <div className="px-4 py-2 border-b border-slate-800/80 bg-[#090D16] flex gap-2">
                {(
                  [
                    ['readme', 'README', FileText],
                    ['source', `Source (${files.length})`, Code2],
                    ['logs', 'Build & Test Logs', Terminal],
                    ['preview', 'Live Preview', ExternalLink],
                  ] as const
                ).map(([id, label, Icon]) => (
                  <button type="button"
                    key={id}
                    onClick={() => setInspectorTab(id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer ${
                      inspectorTab === id
                        ? 'bg-slate-800 text-white font-medium'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {/* Tab Content */}
              <div className="p-4 max-h-[560px] overflow-y-auto">
                {inspectorTab === 'readme' && (
                  <MarkdownView content={selectedApp.readmeMarkdown || '*No README recorded.*'} />
                )}

                {inspectorTab === 'source' && (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4 space-y-1 border-r border-slate-800 pr-2">
                      {files.map((f) => (
                        <button type="button"
                          key={f.path}
                          onClick={() => void selectFile(f.path)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg font-mono text-[11px] truncate cursor-pointer ${
                            activeFilePath === f.path
                              ? 'bg-cyan-500/15 text-cyan-200'
                              : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                          }`}
                        >
                          {f.path}
                        </button>
                      ))}
                    </div>
                    <pre className="md:col-span-8 text-[11px] font-mono text-slate-200 bg-[#06080D] p-3 rounded-xl border border-slate-800 overflow-x-auto max-h-[460px]">
                      {activeFileContent}
                    </pre>
                  </div>
                )}

                {inspectorTab === 'logs' && (
                  <div className="space-y-3 text-xs font-mono">
                    <div>
                      <div className="text-slate-400 mb-1">Build & Syntax Log:</div>
                      <pre className="bg-[#06080D] p-3 rounded-xl border border-slate-800 text-emerald-200 overflow-x-auto">
                        {selectedApp.buildLog || 'No build log.'}
                      </pre>
                    </div>
                    <div>
                      <div className="text-slate-400 mb-1">Automated Test Log:</div>
                      <pre className="bg-[#06080D] p-3 rounded-xl border border-slate-800 text-cyan-200 overflow-x-auto">
                        {selectedApp.testLog || 'No test log.'}
                      </pre>
                    </div>
                    {runtimeLogs.length > 0 && (
                      <div>
                        <div className="text-slate-400 mb-1">Runtime Process Output:</div>
                        <pre className="bg-[#06080D] p-3 rounded-xl border border-slate-800 text-slate-300 overflow-x-auto">
                          {runtimeLogs.join('\n')}
                        </pre>
                      </div>
                    )}
                  </div>
                )}

                {inspectorTab === 'preview' && (
                  <div className="space-y-3">
                    {selectedApp.deploymentStatus === 'running_local' &&
                    selectedApp.previewUrl ? (
                      <>
                        <div className="flex items-center justify-between text-xs bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2">
                          <span className="font-mono text-emerald-200">
                            Running in isolated process at {selectedApp.previewUrl}
                          </span>
                          <a
                            href={selectedApp.previewUrl}
                            target="_blank"
                            rel="noreferrer noopener noreferrer"
                            className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                          >
                            Open Tab
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                        <iframe
                          src={selectedApp.previewUrl}
                          title={selectedApp.name}
                          className="w-full h-[440px] rounded-xl border border-slate-700 bg-white"
                        />
                      </>
                    ) : (
                      <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                        <div>Application runtime is currently stopped.</div>
                        <button type="button"
                          onClick={() => void handleStart(selectedApp.id)}
                          className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold cursor-pointer"
                        >
                          Start Isolated Preview
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
