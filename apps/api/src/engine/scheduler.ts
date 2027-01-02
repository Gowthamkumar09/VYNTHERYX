import fs from 'node:fs';
import path from 'node:path';
import type { SchedulerRunDTO } from '@vyntheryx/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import type { AutonomousAppFactory } from './app-factory.js';
import type { BugIntelligenceEngine } from './bug-repair.js';
import type { DailyEngineeringEngine } from './daily-engineering.js';
import type { GlobalIntelligenceEngine } from './global-intelligence.js';
import { DuplicateAppError } from './app-dedupe.js';
import { alwaysOnTick } from './always-on.js';
import { FailureAlerter } from './failure-alert.js';
import { logEvent } from '../observability.js';
import { fenceOperatorInput, OPERATOR_INPUT_RULE } from '../security/prompt-fencing.js';

interface DailyIdeaProposal {
  appName: string;
  category:
    | 'AI Application'
    | 'SaaS Platform'
    | 'Business Application'
    | 'Productivity Tool'
    | 'Developer Tool'
    | 'Education Platform'
    | 'E-Commerce'
    | 'Finance Application'
    | 'Automation Platform'
    | 'Data Analytics'
    | 'AI/ML Application';
  prompt: string;
  utilityRationale: string;
  uniquenessNotes: string;
}

export function getIstParts(date = new Date()): {
  dateIst: string;
  hour: number;
  minute: number;
  isoIstLabel: string;
} {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const dateIst = `${get('year')}-${get('month')}-${get('day')}`;
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return {
    dateIst,
    hour,
    minute,
    isoIstLabel: `${dateIst} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} IST`,
  };
}

export function computeNextIstRun(
  hourIst: number,
  minuteIst: number,
  now = new Date(),
): string {
  const current = getIstParts(now);
  const passedToday =
    current.hour > hourIst ||
    (current.hour === hourIst && current.minute >= minuteIst);
  const targetDay = new Date(now.getTime() + (passedToday ? 86400_000 : 0));
  const targetParts = getIstParts(targetDay);
  return `${targetParts.dateIst} ${String(hourIst).padStart(2, '0')}:${String(minuteIst).padStart(2, '0')} IST (Asia/Kolkata)`;
}

/** Actions is the engine there; in-process scheduler must not double-run. */
export function schedulerDuplicationBlocked(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GITHUB_ACTIONS === 'true' && !env.NODE_TEST_CONTEXT && env.VYNTHERYX_ALLOW_SCHEDULER_IN_ACTIONS !== '1';
}

export class DailyAutonomousScheduler {
  private timer: NodeJS.Timeout | null = null;
  private workerBusy = false;
  private readonly workerId = `wrk_${process.pid}`;
  private readonly runningLocks = new Set<string>();
  private readonly lastDiscoveryRunMs = new Map<string, number>();
  private dailyEngine: DailyEngineeringEngine | null = null;
  private globalIntel: GlobalIntelligenceEngine | null = null;
  private ticking = false;
  private lastJobFinishedAtMs = 0;
  private readonly failureAlerter: FailureAlerter;

  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
    private readonly factory: AutonomousAppFactory,
    private readonly bugEngine: BugIntelligenceEngine,
    private readonly config: AppConfig,
  ) {
    this.failureAlerter = new FailureAlerter(config.alertWebhookUrl);
  }

  /** Structured log + opt-in alert webhook; never throws into the loop. */
  private reportFailure(event: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    logEvent('error', event, { error: message });
    void this.failureAlerter.notify(event, message);
  }

  attachDailyEngineering(engine: DailyEngineeringEngine): void {
    this.dailyEngine = engine;
  }

  attachGlobalIntelligence(engine: GlobalIntelligenceEngine): void {
    this.globalIntel = engine;
  }

  /** True only when the opt-in 24/7 scheduler (VYNTHERYX_SCHEDULER=1) is on. */
  get isEnabled(): boolean {
    return this.config.scheduler.enabled;
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    if (schedulerDuplicationBlocked()) {
      console.log('[scheduler] in-process scheduler blocked in GitHub Actions (duplication guard); Actions workflows are the engine.');
      return;
    }
    if (!this.config.scheduler.enabled) {
      console.log(
        '[scheduler] in-process scheduler disabled (set VYNTHERYX_SCHEDULER=1 on a 24/7 host to enable); GitHub Actions remains the engine.',
      );
      return;
    }
    const { tickMs, discoveryIntervalMs, dailyHourIst, dailyMinuteIst } =
      this.config.scheduler;
    console.log(
      `[scheduler] 24/7 scheduler enabled: daily mission next at ${computeNextIstRun(dailyHourIst, dailyMinuteIst)}, discovery every ${Math.round(discoveryIntervalMs / 3600000)}h, jobs run sequentially.`,
    );
    // Always-on loop: scout + all-25 sweep + heartbeat every tick,
    // quota-bounded inside alwaysOnTick. Never stops while host is awake.
    void alwaysOnTick(this.config.rootDir, this.config.reportsDir, this.config.githubToken || undefined)
      .catch((err) => this.reportFailure('always_on_tick_failed', err));
    this.timer = setInterval(() => {
      void alwaysOnTick(this.config.rootDir, this.config.reportsDir, this.config.githubToken || undefined)
        .catch((err) => this.reportFailure('always_on_tick_failed', err));
      void this.tick().catch((err) =>
        this.reportFailure('scheduler_tick_failed', err),
      );
      void this.processNextQueuedJob().catch((err) =>
        this.reportFailure('scheduler_job_failed', err),
      );
    }, tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = new Date()): Promise<void> {
    if (this.ticking) return; // never overlap ticks
    this.ticking = true;
    try {
      await this.tickOnce(now);
    } finally {
      this.ticking = false;
    }
  }

  private async tickOnce(now: Date): Promise<void> {
    const ist = getIstParts(now);
    const { dailyHourIst, dailyMinuteIst, discoveryIntervalMs } =
      this.config.scheduler;
    for (const ws of this.store.listWorkspaces()) {
      const settings = this.store.getWorkspaceSettings(ws.id);
      if (!settings.dailyScheduleEnabled) continue;
      const dailyAlreadyQueued = this.store
        .listJobs(ws.id)
        .some(
          (j) =>
            j.jobType === 'daily_autonomous_pipeline' &&
            (j.status === 'queued' || j.status === 'running'),
        );
      if (
        ist.hour === dailyHourIst &&
        ist.minute >= dailyMinuteIst &&
        !this.store.hasRunForIstDate(ws.id, ist.dateIst) &&
        !this.runningLocks.has(ws.id) &&
        !dailyAlreadyQueued
      ) {
        if (this.gateway.hasConfiguredProvider()) {
          this.store.enqueueJob({
            workspaceId: ws.id,
            jobType: 'daily_autonomous_pipeline',
            payload: { dateIst: ist.dateIst, triggerType: 'cron_ist' },
          });
          void this.processNextQueuedJob().catch((err) =>
            this.reportFailure('scheduler_job_failed', err),
          );
        }
      }

      // Autonomous Global Problem Discovery (configurable interval,
      // default 6h to stay inside Groq free-tier limits)
      if (this.globalIntel && this.gateway.hasConfiguredProvider()) {
        const lastMs = this.lastDiscoveryRunMs.get(ws.id) ?? 0;
        const fourHoursMs = discoveryIntervalMs;
        const hasRecentQueued = this.store
          .listJobs(ws.id)
          .some(
            (j) =>
              j.jobType === 'global_problem_discovery' &&
              (j.status === 'queued' || j.status === 'running'),
          );
        if (!hasRecentQueued && now.getTime() - lastMs >= fourHoursMs) {
          const sources = this.store.listResearchSources(ws.id);
          const scannedRecently = sources.some(
            (s) =>
              s.lastScannedAt &&
              now.getTime() - new Date(s.lastScannedAt).getTime() < fourHoursMs,
          );
          if (!scannedRecently && sources.length > 0) {
            this.lastDiscoveryRunMs.set(ws.id, now.getTime());
            this.store.enqueueJob({
              workspaceId: ws.id,
              jobType: 'global_problem_discovery',
              payload: { forceScan: false, executeTop: false },
            });
            void this.processNextQueuedJob().catch((err) =>
            this.reportFailure('scheduler_job_failed', err),
          );
          }
        }
      }
    }
  }

  async processNextQueuedJob(): Promise<void> {
    if (this.workerBusy) return; // strictly sequential: one job at a time
    const gapMs = this.config.scheduler.jobGapMs;
    if (
      gapMs > 0 &&
      this.lastJobFinishedAtMs > 0 &&
      Date.now() - this.lastJobFinishedAtMs < gapMs
    ) {
      return; // token-budget quiet gap; the next tick retries
    }
    const job = this.store.claimNextQueuedJob(this.workerId);
    if (!job) return;
    this.workerBusy = true;
    try {
      if (job.jobType === 'daily_autonomous_pipeline') {
        const trigger =
          (job.payload.triggerType as SchedulerRunDTO['triggerType']) ||
          'cron_ist';
        await this.executeDailyMission(job.workspaceId, trigger);
      } else if (
        job.jobType === 'daily_engineering_commits' &&
        this.dailyEngine
      ) {
        await this.dailyEngine.runDailyWorkflow(job.workspaceId, 'cron_ist');
      } else if (
        job.jobType === 'global_problem_discovery' &&
        this.globalIntel
      ) {
        await this.globalIntel.discoverAndEvaluate(job.workspaceId, {
          forceScan: Boolean(job.payload.forceScan),
          executeTop: Boolean(job.payload.executeTop),
        });
      }
      this.store.updateJobStatus(job.id, { status: 'completed', lockedBy: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (job.attempts < job.maxAttempts) {
        const retryAt = new Date(
          Date.now() + Math.pow(2, job.attempts) * 60_000,
        ).toISOString();
        this.store.updateJobStatus(job.id, {
          status: 'queued',
          lockedBy: null,
          nextRunAt: retryAt,
          error: msg,
        });
      } else {
        this.store.updateJobStatus(job.id, {
          status: 'dead_letter',
          lockedBy: null,
          error: `Exhausted ${job.maxAttempts} attempts: ${msg}`,
        });
        this.store.appendExecutionEvent({
          workspaceId: job.workspaceId,
          sourceType: 'scheduler',
          sourceId: job.id,
          eventType: 'scheduler.job.dead_letter',
          payload: { jobType: job.jobType, attempts: job.attempts, error: msg },
        });
      }
    } finally {
      this.workerBusy = false;
      this.lastJobFinishedAtMs = Date.now();
    }
  }

  getScheduleOverview(workspaceId: string) {
    const settings = this.store.getWorkspaceSettings(workspaceId);
    const ist = getIstParts();
    return {
      timezone: 'Asia/Kolkata',
      currentIstTime: ist.isoIstLabel,
      enabled: settings.dailyScheduleEnabled,
      inProcessSchedulerEnabled: this.config.scheduler.enabled,
      discoveryIntervalHours: Math.round(
        this.config.scheduler.discoveryIntervalMs / 3600000,
      ),
      scheduledTimeIst: `${String(this.config.scheduler.dailyHourIst).padStart(2, '0')}:${String(this.config.scheduler.dailyMinuteIst).padStart(2, '0')} IST`,
      nextExecutionIst: computeNextIstRun(
        this.config.scheduler.dailyHourIst,
        this.config.scheduler.dailyMinuteIst,
      ),
      isLockedRunning: this.runningLocks.has(workspaceId),
      workerStatus: this.workerBusy ? 'processing' : 'idle',
      jobs: this.store.listJobs(workspaceId),
      hostingNotice:
        'Scheduler & SQLite background job queue run persistently inside the VYNTHERYX backend process independent of any browser tab, and .github/workflows/daily-engineering.yml provides cloud scheduling at 00:30 UTC (06:00 AM IST) when repository secrets are configured.',
      runs: this.store.listSchedulerRuns(workspaceId),
    };
  }

  async executeDailyMission(
    workspaceId: string,
    triggerType: SchedulerRunDTO['triggerType'] = 'manual',
  ): Promise<SchedulerRunDTO> {
    if (this.runningLocks.has(workspaceId)) {
      throw new Error('Daily autonomous mission is already executing.');
    }
    this.runningLocks.add(workspaceId);
    const ist = getIstParts();
    const run = this.store.createSchedulerRun({
      workspaceId,
      jobName: 'VYNTHERYX Daily Autonomous Operations (06:00 IST)',
      runDateIst: ist.dateIst,
      triggerType,
    });

    this.store.appendExecutionEvent({
      workspaceId,
      sourceType: 'scheduler',
      sourceId: run.id,
      eventType: 'scheduler.mission.started',
      payload: { runDateIst: ist.dateIst, triggerType },
    });

    try {
      // 1. Run Global Autonomous Problem Discovery & Solution Decision Engine first
      let globalSummary = '';
      let globalBuiltAppId: string | null = null;
      if (this.globalIntel) {
        try {
          const gi = await this.globalIntel.discoverAndEvaluate(workspaceId, {
            forceScan: triggerType === 'manual',
            executeTop: true,
          });
          globalBuiltAppId = gi.executedAppId;
          globalSummary = `Global Discovery: ${gi.sourcesScanned} source(s) scanned, ${gi.discovered.length} problem(s) evaluated. `;
        } catch (giErr) {
          globalSummary = `Global Discovery partial note: ${giErr instanceof Error ? giErr.message : String(giErr)}. `;
        }
      }

      // 2. Run the 10-meaningful-commit daily engineering workflow if attached
      let dailyEngSummary = '';
      if (this.dailyEngine) {
        const engReport = await this.dailyEngine.runDailyWorkflow(
          workspaceId,
          triggerType === 'cron_ist' ? 'cron_ist' : 'manual',
          10,
        );
        dailyEngSummary = `Engineering: ${engReport.commitsVerified}/${engReport.targetCommits} verified commits across ${engReport.reposInspected} repo(s). `;
      }

      // 3. Fallback synthesis via Idea Intelligence only if Global Discovery did not already build today
      let app = globalBuiltAppId ? this.store.getApplication(globalBuiltAppId) : null;
      let ideaRationale = 'Selected autonomously by Global Problem Discovery & Opportunity Scoring Engine.';
      let uniquenessNotes = 'Deduplicated via Jaccard/URL checks across public feeds.';
      if (!app) {
        const existingApps = this.store.listApplications(workspaceId);
        const existingNames = existingApps.map((a) => a.name).join(', ');
        const ideaRes = await this.gateway.generateJson<DailyIdeaProposal>({
          temperature: 0.6,
          systemInstruction:
            OPERATOR_INPUT_RULE + ' You are VYNTHERYX Idea Intelligence Agent running the daily 06:00 AM IST autonomous mission. Propose one practical, unique, useful software application not duplicating existing applications.',
          messages: [
            {
              role: 'user',
              content: fenceOperatorInput('scheduler-existing-apps', `Existing applications in portfolio: [${existingNames || 'none'}]`) + '\nGenerate one new high-utility web application idea.',
            },
          ],
          jsonSchema: {
            type: 'object',
            properties: {
              appName: { type: 'string' },
              category: {
                type: 'string',
                enum: [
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
                ],
              },
              prompt: { type: 'string' },
              utilityRationale: { type: 'string' },
              uniquenessNotes: { type: 'string' },
            },
            required: [
              'appName',
              'category',
              'prompt',
              'utilityRationale',
              'uniquenessNotes',
            ],
          },
        });
        ideaRationale = ideaRes.data.utilityRationale;
        uniquenessNotes = ideaRes.data.uniquenessNotes;
        try {
          app = await this.factory.generateApplication({
            workspaceId,
            appName: ideaRes.data.appName,
            category: ideaRes.data.category,
            prompt: ideaRes.data.prompt,
            autoStartPreview: false,
          });
        } catch (err) {
          // Dedupe rule fired: completing without a new app is the
          // correct outcome, not a failed mission. The skip (with the
          // matched existing repo) goes in the report below.
          if (!(err instanceof DuplicateAppError)) throw err;
          uniquenessNotes = err.message;
          app =
            this.store
              .listApplications(workspaceId)
              .find((a) => a.slug === err.match.matched.slug) ?? null;
        }
      }

      if (app) {
        const scan = await this.bugEngine.scanApplication(app.id);
        const settings = this.store.getWorkspaceSettings(workspaceId);
        if (
          scan.bugsDetected.length > 0 &&
          settings.autonomyPolicy === 'safe_auto_repair'
        ) {
          for (const b of scan.bugsDetected) {
            await this.bugEngine.repairBug(b.id);
          }
        }
      }

      const refreshedApp = app ? this.store.getApplication(app.id)! : null;
      const reportMd = [
        `# VYNTHERYX Daily Autonomous Engineering Report (${ist.dateIst})`,
        '',
        `- **Trigger:** \`${triggerType}\``,
        refreshedApp
          ? `- **Generated Application:** **${refreshedApp.name}** (\`${refreshedApp.slug}\`, \`${refreshedApp.language}\`)`
          : '- **Generated Application:** none (duplicate-skipped, see below)',
        refreshedApp
          ? `- **Build Status:** ${refreshedApp.buildStatus} · **Test Status:** ${refreshedApp.testStatus}`
          : '',
        globalSummary ? `- **${globalSummary}**` : '',
        dailyEngSummary ? `- **${dailyEngSummary}**` : '',
        '',
        '## Idea & Opportunity Evaluation',
        `- **Selection Rationale:** ${ideaRationale}`,
        `- **Uniqueness & Deduplication:** ${uniquenessNotes}`,
      ]
        .filter(Boolean)
        .join('\n');

      fs.mkdirSync(this.config.reportsDir, { recursive: true });
      const dailyDir = path.join(this.config.reportsDir, 'daily');
      fs.mkdirSync(dailyDir, { recursive: true });
      const reportPath = path.join(dailyDir, `mission-${ist.dateIst}-${run.id}.md`);
      fs.writeFileSync(reportPath, reportMd, 'utf8');

      const report = this.store.createEngineeringReport({
        workspaceId,
        title: `Daily Autonomous Report (${ist.dateIst}) — ${refreshedApp?.name ?? 'duplicate-skipped'}`,
        reportType: 'daily_autonomous',
        markdown: reportMd,
        metrics: {
          buildStatus: refreshedApp?.buildStatus ?? 'skipped',
          testStatus: refreshedApp?.testStatus ?? 'skipped',
          openBugs: refreshedApp?.openBugCount ?? 0,
        },
        filePath: reportPath,
      });

      const finished = this.store.updateSchedulerRun(run.id, {
        status: 'completed',
        summary: refreshedApp
          ? `${dailyEngSummary}Generated "${refreshedApp.name}" (build=${refreshedApp.buildStatus}, tests=${refreshedApp.testStatus})`
          : `${dailyEngSummary}${uniquenessNotes}`,
        generatedAppId: refreshedApp?.id,
        reportId: report.id,
        completedAt: new Date().toISOString(),
      })!;

      this.store.appendExecutionEvent({
        workspaceId,
        sourceType: 'scheduler',
        sourceId: run.id,
        eventType: 'scheduler.mission.completed',
        payload: { appId: refreshedApp?.id ?? null, reportId: report.id },
      });

      return finished;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failed = this.store.updateSchedulerRun(run.id, {
        status: 'failed',
        error: msg,
        summary: `Daily mission failed: ${msg}`,
        completedAt: new Date().toISOString(),
      })!;
      this.store.appendExecutionEvent({
        workspaceId,
        sourceType: 'scheduler',
        sourceId: run.id,
        eventType: 'scheduler.mission.failed',
        payload: { error: msg },
      });
      return failed;
    } finally {
      this.runningLocks.delete(workspaceId);
    }
  }
}
