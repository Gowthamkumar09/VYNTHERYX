import type {
  ProviderDTO,
  ProviderType,
  WorkspaceSettingsDTO,
} from '@vyntheryx/shared';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  Save,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface SettingsVaultPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  recommendedModels: Record<string, string[]>;
  onRefresh: () => Promise<void>;
}

const DEFAULT_MODEL_BY_TYPE: Record<ProviderType, string> = {
  gemini: 'gemini-4-hydrogen',
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-20250514',
  ollama: 'llama3.2',
};

const DEFAULT_URL_BY_TYPE: Record<ProviderType, string> = {
  gemini: '',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  ollama: 'http://127.0.0.1:11434',
};

export function SettingsVaultPage({
  workspaceId,
  providers,
  recommendedModels,
  onRefresh,
}: SettingsVaultPageProps) {
  const [name, setName] = useState('Google Gemini Primary');
  const [type, setType] = useState<ProviderType>('gemini');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [defaultModel, setDefaultModel] = useState('gemini-4-hydrogen');
  const [isDefault, setIsDefault] = useState(true);
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const [settings, setSettings] = useState<WorkspaceSettingsDTO | null>(null);
  const [preferredStack, setPreferredStack] = useState('');
  const [autonomyPolicy, setAutonomyPolicy] = useState<
    'manual_approval' | 'safe_auto_repair'
  >('manual_approval');
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [dailyHourIst, setDailyHourIst] = useState(6);
  const [dailyMinuteIst, setDailyMinuteIst] = useState(0);
  const [githubOwner, setGithubOwner] = useState('Gowthamkumar09');
  const [githubRepo, setGithubRepo] = useState('vyntheryx');
  const [githubToken, setGithubToken] = useState('');
  const [deployWebhookUrl, setDeployWebhookUrl] = useState('');
  const [tokenBudgetLimit, setTokenBudgetLimit] = useState(2500000);
  const [savingSettings, setSavingSettings] = useState(false);

  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    api.getWorkspaceSettings(workspaceId).then(({ settings: s }) => {
      setSettings(s);
      setPreferredStack(s.preferredStack);
      setAutonomyPolicy(s.autonomyPolicy);
      setDailyEnabled(s.dailyScheduleEnabled);
      setDailyHourIst(s.dailyScheduleHourIst);
      setDailyMinuteIst(s.dailyScheduleMinuteIst);
      setGithubOwner(s.githubOwner);
      setGithubRepo(s.githubRepo);
      setDeployWebhookUrl(s.deployWebhookUrl);
      setTokenBudgetLimit(s.tokenBudgetLimit);
    });
  }, [workspaceId]);

  const handleTypeChange = (nextType: ProviderType) => {
    setType(nextType);
    setDefaultModel(DEFAULT_MODEL_BY_TYPE[nextType]);
    setBaseUrl(DEFAULT_URL_BY_TYPE[nextType]);
    if (nextType === 'gemini') setName('Google Gemini Primary');
    if (nextType === 'openai') setName('OpenAI / Compatible');
    if (nextType === 'anthropic') setName('Anthropic Claude');
    if (nextType === 'ollama') setName('Local Ollama');
  };

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProvider(true);
    setFeedback(null);
    try {
      await api.createProvider({
        name,
        type,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        defaultModel: defaultModel.trim(),
        isDefault,
      });
      setApiKey('');
      await onRefresh();
      setFeedback({
        ok: true,
        message: 'Provider saved to AES-256-GCM encrypted SQLite vault.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingProvider(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    setFeedback(null);
    try {
      const { result } = await api.testProvider(id);
      await onRefresh();
      setFeedback({
        ok: result.ok,
        message: `${result.message} (${result.latencyMs} ms)`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setFeedback(null);
    try {
      const { settings: updated } = await api.updateWorkspaceSettings(
        workspaceId,
        {
          preferredStack,
          autonomyPolicy,
          dailyScheduleEnabled: dailyEnabled,
          dailyScheduleHourIst: dailyHourIst,
          dailyScheduleMinuteIst: dailyMinuteIst,
          githubOwner,
          githubRepo,
          ...(githubToken.trim() ? { githubToken: githubToken.trim() } : {}),
          deployWebhookUrl: deployWebhookUrl.trim(),
          tokenBudgetLimit,
        },
      );
      setSettings(updated);
      setGithubToken('');
      setFeedback({
        ok: true,
        message: 'Intelligence Settings & encrypted GitHub credentials updated.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const modelSuggestions = recommendedModels[type] ?? [
    DEFAULT_MODEL_BY_TYPE[type],
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2">
          <Settings className="w-6 h-6 text-cyan-400" />
          Intelligence Settings & Encrypted Provider Vault
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Configure AI providers, task autonomy policies, 06:00 AM IST scheduler timing, central GitHub integration, and deployment webhooks.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border p-3.5 text-xs flex items-center gap-2.5 ${
            feedback.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Providers Vault */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleCreateProvider}
          className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Plus className="w-4 h-4 text-cyan-400" />
            Add Model Provider
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['gemini', 'Google Gemini'],
                ['openai', 'OpenAI / Compat'],
                ['anthropic', 'Anthropic'],
                ['ollama', 'Ollama Local'],
              ] as const
            ).map(([val, label]) => (
              <button
                type="button"
                key={val}
                onClick={() => handleTypeChange(val)}
                className={`px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                  type === val
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Display Name"
            className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs text-slate-100"
          />

          <div className="space-y-1.5">
            <input
              required
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="Default model"
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
            />
            <div className="flex flex-wrap gap-1.5">
              {modelSuggestions.map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setDefaultModel(m)}
                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 hover:text-cyan-300 cursor-pointer"
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {type !== 'ollama' && (
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                type === 'gemini'
                  ? 'Gemini API Key (AIza...)'
                  : type === 'anthropic'
                    ? 'Anthropic API Key (sk-ant-...)'
                    : 'API Key (sk-...)'
              }
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
            />
          )}

          {type !== 'gemini' && (
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={DEFAULT_URL_BY_TYPE[type]}
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
            />
          )}

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="accent-cyan-400"
            />
            Set as default active provider
          </label>

          <button
            type="submit"
            disabled={savingProvider}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 px-4 py-2.5 text-xs font-semibold text-slate-950 cursor-pointer"
          >
            {savingProvider ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            Encrypt & Save Provider
          </button>
        </form>

        <div className="lg:col-span-7 space-y-3">
          <h2 className="font-display text-sm font-semibold text-white">
            Configured AI Endpoints ({providers.length})
          </h2>

          {providers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
              <KeyRound className="w-7 h-7 text-slate-500 mx-auto" />
              <div className="text-sm font-medium text-slate-300">
                No AI providers configured yet
              </div>
              <p className="text-xs text-slate-500">
                Configure Gemini, OpenAI-compatible, Anthropic, or Ollama on the left (or in <code className="text-cyan-300">.env</code>).
              </p>
            </div>
          ) : (
            providers.map((p) => (
              <div
                key={p.id}
                className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Server className="w-4 h-4 text-cyan-400" />
                      <span className="font-semibold text-sm text-white">
                        {p.name}
                      </span>
                      <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        {p.type}
                      </span>
                      {p.isDefault && (
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                          Default
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-1">
                      Model: {p.defaultModel}
                      {p.maskedKey && ` · Key: ${p.maskedKey}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.lastTestStatus && (
                      <StatusBadge status={p.lastTestStatus} size="xs" />
                    )}
                    <button type="button"
                      onClick={() => void handleTest(p.id)}
                      disabled={testingId === p.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs text-slate-200 cursor-pointer"
                    >
                      {testingId === p.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                      ) : (
                        <Zap className="w-3.5 h-3.5 text-cyan-400" />
                      )}
                      Test Live
                    </button>
                    {p.source === 'database' && !p.isDefault && (
                      <button type="button"
                        onClick={() =>
                          void api
                            .updateProvider(p.id, { isDefault: true })
                            .then(onRefresh)
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-800 text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        Default
                      </button>
                    )}
                    {p.source === 'database' && (
                      <button type="button"
                        onClick={() =>
                          void api.deleteProvider(p.id).then(onRefresh)
                        }
                        className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {p.lastTestMessage && (
                  <div className="text-[11px] font-mono text-slate-400 bg-[#07090F] rounded-lg px-3 py-1.5 border border-slate-800/80">
                    {p.lastTestMessage}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Workspace Autonomy, GitHub & Scheduler Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-4"
      >
        <h2 className="font-display text-base font-semibold text-white">
          Autonomous Engineering, GitHub & Daily Schedule Policy
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="text-slate-400 block mb-1">
              Preferred Engineering Stack
            </label>
            <input
              value={preferredStack}
              onChange={(e) => setPreferredStack(e.target.value)}
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">
              Bug Self-Repair Autonomy Policy
            </label>
            <select
              value={autonomyPolicy}
              onChange={(e) =>
                setAutonomyPolicy(
                  e.target.value as 'manual_approval' | 'safe_auto_repair',
                )
              }
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 text-white"
            >
              <option value="manual_approval">
                Require Explicit Approval for Repairs
              </option>
              <option value="safe_auto_repair">
                Safe Auto-Repair (Verified Regression Tests Only)
              </option>
            </select>
          </div>

          <div>
            <label className="text-slate-400 block mb-1">
              Central GitHub Owner / Repo
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={githubOwner}
                onChange={(e) => setGithubOwner(e.target.value)}
                placeholder="Gowthamkumar09"
                className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <input
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                placeholder="vyntheryx"
                className="rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-slate-400 block mb-1">
              GitHub Personal Access Token{' '}
              {settings?.maskedGithubToken && (
                <span className="font-mono text-emerald-400">
                  ({settings.maskedGithubToken})
                </span>
              )}
            </label>
            <input
              type="password"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              placeholder="Leave blank to keep existing token (ghp_...)"
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
            />
          </div>

          <div>
            <label className="text-slate-400 block mb-1">
              Deployment Webhook URL (Optional)
            </label>
            <input
              value={deployWebhookUrl}
              onChange={(e) => setDeployWebhookUrl(e.target.value)}
              placeholder="https://api.vercel.com/v1/integrations/deploy/..."
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 items-end">
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={dailyEnabled}
                onChange={(e) => setDailyEnabled(e.target.checked)}
                className="accent-cyan-400"
              />
              Daily IST Run
            </label>
            <div>
              <label className="text-slate-400 block mb-1">Hour (IST)</label>
              <input
                type="number"
                min={0}
                max={23}
                value={dailyHourIst}
                onChange={(e) => setDailyHourIst(Number(e.target.value))}
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Min (IST)</label>
              <input
                type="number"
                min={0}
                max={59}
                value={dailyMinuteIst}
                onChange={(e) => setDailyMinuteIst(Number(e.target.value))}
                className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-slate-400 block mb-1">
              Token Budget Alert Limit
            </label>
            <input
              type="number"
              min={0}
              value={tokenBudgetLimit}
              onChange={(e) => setTokenBudgetLimit(Number(e.target.value))}
              className="w-full rounded-xl bg-[#07090F] border border-slate-800 px-3 py-2 font-mono text-white"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            Save Intelligence Settings
          </button>
        </div>
      </form>
    </div>
  );
}
