import type {
  GeneratedApplicationDTO,
  GrowthAnalyticsSnapshotDTO,
  GrowthAssetDTO,
  GrowthCampaignItemDTO,
  GrowthProfileDTO,
  ProviderDTO,
} from '@vyntheryx/shared';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Download,
  Image,
  Loader2,
  Megaphone,
  RefreshCw,
  SearchCheck,
  ShieldAlert,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NavSection } from '../components/BrandLogo';
import { MarkdownView } from '../components/MarkdownView';
import { ProviderSetupBanner } from '../components/ProviderSetupBanner';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../lib/api';

interface GrowthPublicityPageProps {
  workspaceId: string;
  providers: ProviderDTO[];
  onNavigate: (s: NavSection) => void;
}

type GrowthSubTab =
  | 'overview'
  | 'marketing'
  | 'campaigns'
  | 'studio'
  | 'communities'
  | 'calendar'
  | 'analytics';

export function GrowthPublicityPage({
  workspaceId,
  providers,
  onNavigate,
}: GrowthPublicityPageProps) {
  const [subTab, setSubTab] = useState<GrowthSubTab>('overview');
  const [apps, setApps] = useState<GeneratedApplicationDTO[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>('');
  const [profiles, setProfiles] = useState<GrowthProfileDTO[]>([]);
  const [campaigns, setCampaigns] = useState<GrowthCampaignItemDTO[]>([]);
  const [assets, setAssets] = useState<GrowthAssetDTO[]>([]);
  const [analytics, setAnalytics] = useState<GrowthAnalyticsSnapshotDTO[]>([]);
  const [recommendations, setRecommendations] = useState<string[]>([]);
  const [persistenceNote, setPersistenceNote] = useState<string>('');
  const [orgGrowth, setOrgGrowth] = useState<{
    repoFullName: string;
    connected: boolean;
    stars: number;
    forks: number;
    watchers: number;
    openIssues: number;
    openPullRequests: number;
    views14d: number | null;
    clones14d: number | null;
    releasesCount: number;
    contributorsCount: number;
    topics: string[];
    recommendations: string[];
    latestAnnouncementMarkdown: string;
    note: string;
  } | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = async (appId?: string) => {
    const appsRes = await api.listApplications(workspaceId);
    setApps(appsRes.applications);
    const activeId =
      appId ||
      (appsRes.applications.some((a) => a.id === selectedAppId)
        ? selectedAppId
        : appsRes.applications[0]?.id || '');
    setSelectedAppId(activeId);

    const [ov, orgRes] = await Promise.all([
      api.getGrowthOverview(workspaceId, activeId || undefined),
      api.getOrgGrowth(workspaceId).catch(() => ({ summary: null })),
    ]);
    setProfiles(ov.profiles);
    setCampaigns(ov.campaigns);
    setAssets(ov.assets);
    setAnalytics(ov.analytics);
    setRecommendations(ov.recommendations);
    setPersistenceNote(ov.persistence?.source ?? '');
    setOrgGrowth(orgRes.summary);
  };

  useEffect(() => {
    setSelectedAppId('');
    void loadAll();
  }, [workspaceId]);

  useEffect(() => {
    if (selectedAppId) {
      void api.getGrowthOverview(workspaceId, selectedAppId).then((ov) => {
        setProfiles(ov.profiles);
        setCampaigns(ov.campaigns);
        setAssets(ov.assets);
        setAnalytics(ov.analytics);
        setRecommendations(ov.recommendations);
        setPersistenceNote(ov.persistence?.source ?? '');
      });
    }
  }, [selectedAppId]);

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusyAction(key);
    setErrorMsg(null);
    try {
      await fn();
      await loadAll(selectedAppId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const activeProfile = profiles.find((p) => p.applicationId === selectedAppId);
  const latestSnap = analytics[0] || null;

  const downloadAsset = (asset: GrowthAssetDTO) => {
    const blob = new Blob([asset.content], { type: asset.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${asset.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${asset.mimeType.includes('svg') ? 'svg' : 'md'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-violet-500/10 border border-violet-500/25 text-[11px] font-mono text-violet-300 mb-2">
            <Megaphone className="w-3 h-3" />
            VYNTHERYX GROWTH & PUBLICITY ENGINE (ETHICAL ORGANIC GROWTH)
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            Repository Marketing, Launch Campaigns & Content Studio
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Optimize GitHub visibility, generate multi-channel developer announcements with approval gates, create SVG launch banners, and track real GitHub analytics.
          </p>
        </div>

        {apps.length > 0 && (
          <select
            value={selectedAppId}
            onChange={(e) => setSelectedAppId(e.target.value)}
            className="rounded-xl bg-[#0C1018] border border-slate-700 px-3 py-2 text-xs font-medium text-white"
          >
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                Project: {a.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {providers.length === 0 && (
        <ProviderSetupBanner onOpenProviders={() => onNavigate('settings')} />
      )}

      {persistenceNote && (
        <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3.5 text-xs text-cyan-100">
          {persistenceNote}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Organisation Open-Source Growth Metrics (Gowthamkumar09/VYNTHERYX) */}
      {orgGrowth && (
        <div className="rounded-2xl border border-cyan-500/25 bg-[#0C1018] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Organisation Growth Telemetry — {orgGrowth.repoFullName}
              </h2>
              <p className="text-xs text-slate-400">{orgGrowth.note}</p>
            </div>
            <StatusBadge
              status={orgGrowth.connected ? 'connected' : 'error'}
              size="xs"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs font-mono">
            {[
              ['Stars', orgGrowth.stars],
              ['Forks', orgGrowth.forks],
              ['Watchers', orgGrowth.watchers],
              ['Views (14d)', orgGrowth.views14d ?? '—'],
              ['Clones (14d)', orgGrowth.clones14d ?? '—'],
              ['Releases', orgGrowth.releasesCount],
              ['Contributors', orgGrowth.contributorsCount],
            ].map(([lbl, val]) => (
              <div
                key={String(lbl)}
                className="rounded-xl bg-[#07090F] border border-slate-800 p-3"
              >
                <div className="text-[10px] text-slate-500">{lbl}</div>
                <div className="text-base font-bold text-white mt-0.5">{val}</div>
              </div>
            ))}
          </div>
          {orgGrowth.latestAnnouncementMarkdown && (
            <div className="rounded-xl bg-[#07090F] border border-slate-800/80 p-3.5 text-xs">
              <MarkdownView content={orgGrowth.latestAnnouncementMarkdown} />
            </div>
          )}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-3">
        {(
          [
            ['overview', 'Growth Overview', Sparkles],
            ['marketing', 'Repo Marketing & SEO', SearchCheck],
            ['campaigns', 'Launch Campaigns', Megaphone],
            ['studio', 'Content Studio (SVG)', Image],
            ['communities', 'Community Discovery', Users],
            ['calendar', 'Publishing Calendar', Calendar],
            ['analytics', 'Growth Analytics', BarChart3],
          ] as const
        ).map(([id, label, Icon]) => (
          <button type="button"
            key={id}
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs cursor-pointer transition ${
              subTab === id
                ? 'bg-violet-500/20 border border-violet-500/40 text-violet-200 font-semibold'
                : 'border border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {apps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-2">
          <Megaphone className="w-7 h-7 text-slate-500 mx-auto" />
          <div className="text-sm font-medium text-slate-300">
            Create an Application First
          </div>
          <p className="text-xs text-slate-500">
            The Growth & Publicity Engine operates on real applications in your Application Library.
          </p>
          <button type="button"
            onClick={() => onNavigate('create_app')}
            className="mt-2 px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Open Application Factory
          </button>
        </div>
      ) : (
        <>
          {/* Quick Action Strip for Selected App */}
          <div className="flex flex-wrap gap-2">
            <button type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('optimize', () =>
                  api.optimizeAppVisibility(selectedAppId),
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              {busyAction === 'optimize' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SearchCheck className="w-3.5 h-3.5" />
              )}
              Audit README & Optimize SEO
            </button>

            <button type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('campaign', () =>
                  api.generateAppCampaign(selectedAppId),
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/20 border border-violet-500/40 text-violet-200 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              {busyAction === 'campaign' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Megaphone className="w-3.5 h-3.5" />
              )}
              Generate 7-Channel Launch Campaign
            </button>

            <button type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('studio', () =>
                  api.generateAppStudioAssets(selectedAppId),
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              {busyAction === 'studio' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Image className="w-3.5 h-3.5" />
              )}
              Generate SVG Banners & Demo Script
            </button>

            <button type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('analytics', () =>
                  api.captureAppAnalytics(selectedAppId),
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              {busyAction === 'analytics' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Sync Real GitHub Metrics
            </button>
          </div>

          {subTab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                  <div className="text-xs text-slate-400">README SEO Score</div>
                  <div className="font-display text-2xl font-bold text-cyan-300 mt-1">
                    {activeProfile ? `${activeProfile.readmeScore}/100` : 'Unscored'}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                  <div className="text-xs text-slate-400">Campaign Drafts</div>
                  <div className="font-display text-2xl font-bold text-white mt-1">
                    {campaigns.length}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                  <div className="text-xs text-slate-400">Studio Assets</div>
                  <div className="font-display text-2xl font-bold text-white mt-1">
                    {assets.length}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4">
                  <div className="text-xs text-slate-400">GitHub Stars</div>
                  <div className="font-display text-2xl font-bold text-emerald-300 mt-1">
                    {latestSnap?.connected ? latestSnap.stars : 'Not Synced'}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-2.5">
                <h3 className="font-display text-sm font-semibold text-white">
                  Growth Intelligence Recommendations & Ethical Guardrails
                </h3>
                {recommendations.length === 0 ? (
                  <p className="text-xs text-emerald-300">
                    All visibility, campaign, and studio checks look healthy for this portfolio!
                  </p>
                ) : (
                  <ul className="list-disc list-inside text-xs text-slate-300 space-y-1">
                    {recommendations.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
                <div className="text-[11px] font-mono text-slate-500 pt-2 border-t border-slate-800">
                  Ethical Policy: Zero fake stars, zero bot engagement, zero spam, zero fabricated testimonials. Approval required before publishing.
                </div>
              </div>
            </div>
          )}

          {subTab === 'marketing' && (
            <div className="rounded-2xl border border-slate-800 bg-[#0C1018] p-5 space-y-4">
              {!activeProfile ? (
                <div className="text-xs text-slate-400">
                  Click "Audit README & Optimize SEO" above to generate SEO metadata, GitHub topics, and README improvement checklist.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-white">
                      {activeProfile.applicationName} — GitHub Visibility Profile
                    </h3>
                    <span className="font-mono text-sm font-bold text-cyan-300">
                      README Score: {activeProfile.readmeScore}/100
                    </span>
                  </div>
                  <div className="text-xs text-slate-200 bg-[#07090F] p-3 rounded-xl border border-slate-800">
                    <strong className="text-cyan-300">SEO Repository Description:</strong>{' '}
                    {activeProfile.seoDescription}
                  </div>
                  <div>
                    <div className="text-xs font-mono text-slate-400 mb-1.5">
                      Recommended GitHub Topics
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeProfile.topics.map((t) => (
                        <span
                          key={t}
                          className="font-mono text-xs px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-200"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-mono text-slate-400 mb-1.5">
                      Conversion & Contributor Onboarding Improvements
                    </div>
                    <ul className="list-disc list-inside text-xs text-slate-300 space-y-1">
                      {activeProfile.readmeRecommendations.map((rec, i) => (
                        <li key={i}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
          )}

          {(subTab === 'campaigns' || subTab === 'calendar') && (
            <div className="space-y-3">
              {campaigns.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  No launch campaign drafts generated yet for this project.
                </div>
              ) : (
                campaigns.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                          {c.channel}
                        </span>
                        <span className="font-semibold text-sm text-white">
                          {c.title}
                        </span>
                        <StatusBadge status={c.approvalStatus} size="xs" />
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        {c.scheduledFor && (
                          <span className="font-mono text-[10px] text-slate-400 mr-2">
                            Target: {new Date(c.scheduledFor).toLocaleDateString()}
                          </span>
                        )}
                        <button type="button"
                          onClick={() =>
                            void runAction(`approve_${c.id}`, () =>
                              api.updateGrowthCampaignStatus(c.id, 'approved'),
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve
                        </button>
                        <button type="button"
                          onClick={() =>
                            void runAction(`reject_${c.id}`, () =>
                              api.updateGrowthCampaignStatus(c.id, 'rejected'),
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-200 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>
                    <MarkdownView content={c.bodyMarkdown} />
                    <div className="flex flex-wrap gap-1.5">
                      {c.hashtags.map((h) => (
                        <span
                          key={h}
                          className="font-mono text-[10px] text-cyan-300"
                        >
                          #{h.replace(/^#/, '')}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'studio' && (
            <div className="space-y-4">
              {assets.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  Click "Generate SVG Banners & Demo Script" above to produce downloadable launch visuals.
                </div>
              ) : (
                assets.map((asset) => (
                  <div
                    key={asset.id}
                    className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-sm text-white">
                          {asset.title}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {asset.assetType} · {asset.mimeType}
                        </div>
                      </div>
                      <button type="button"
                        onClick={() => downloadAsset(asset)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-200 hover:border-cyan-500/50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-400" />
                        Download
                      </button>
                    </div>
                    {asset.mimeType === 'image/svg+xml' ? (
                      <img
                        alt={asset.title}
                        className="w-full rounded-xl overflow-hidden border border-slate-800 bg-[#07090F]"
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(asset.content)}`}
                      />
                    ) : (
                      <MarkdownView content={asset.content} />
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'communities' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {(activeProfile?.targetCommunities ?? []).length === 0 ? (
                <div className="md:col-span-2 rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  Run "Audit README & Optimize SEO" to discover relevant developer communities and posting guidelines.
                </div>
              ) : (
                activeProfile!.targetCommunities.map((comm, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-white">
                        {comm.community}
                      </span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                        {comm.platform}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{comm.audienceFit}</p>
                    <div className="text-[11px] text-amber-200/90 bg-[#07090F] p-2.5 rounded-lg border border-slate-800">
                      <strong>Rules & Etiquette:</strong> {comm.postingRules}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'analytics' && (
            <div className="space-y-4">
              {analytics.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                  Click "Sync Real GitHub Metrics" above to fetch live repository metrics (no fabricated numbers).
                </div>
              ) : (
                analytics.map((snap) => (
                  <div
                    key={snap.id}
                    className="rounded-2xl border border-slate-800 bg-[#0C1018] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          status={snap.connected ? 'connected' : 'error'}
                          size="xs"
                        />
                        <span className="font-mono text-xs text-white">
                          {snap.githubRepo}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500">
                        {new Date(snap.capturedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs font-mono pt-1">
                      <div>Stars: {snap.stars}</div>
                      <div>Forks: {snap.forks}</div>
                      <div>Watchers: {snap.watchers}</div>
                      <div>Issues: {snap.openIssues}</div>
                      <div>PRs: {snap.openPullRequests}</div>
                      <div>
                        14d Views: {snap.views14d !== null ? snap.views14d : 'N/A'}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-400">{snap.note}</div>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
