import fs from 'node:fs';
import path from 'node:path';
import type { SchedulerRunDTO } from '@vyntrix/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { AppConfig } from '../config.js';
import type { VyntrixStore } from '../db/repositories.js';
import type { AutonomousAppFactory } from './app-factory.js';
import type { BugIntelligenceEngine } from './bug-repair.js';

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

export class DailyAutonomousScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly runningLocks = new Set<string>();

  constructor(
    private readonly store: VyntrixStore,
    private readonly gateway: ModelGateway,
    private readonly factory: AutonomousAppFactory,
    private readonly bugEngine: BugIntelligenceEngine,
    private readonly config: AppConfig,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    const ist = getIstParts();
    for (const ws of this.store.listWorkspaces()) {
      const settings = this.store.getWorkspaceSettings(ws.id);
      if (!settings.dailyScheduleEnabled) continue;
      if (
        ist.hour === settings.dailyScheduleHourIst &&
        ist.minute >= settings.dailyScheduleMinuteIst &&
        !this.store.hasRunForIstDate(ws.id, ist.dateIst) &&
        !this.runningLocks.has(ws.id)
      ) {
        if (this.gateway.hasConfiguredProvider()) {
          void this.executeDailyMission(ws.id, 'cron_ist');
        }
      }
    }
  }

  getScheduleOverview(workspaceId: string) {
    const settings = this.store.getWorkspaceSettings(workspaceId);
    const ist = getIstParts();
    return {
      timezone: 'Asia/Kolkata',
      currentIstTime: ist.isoIstLabel,
      enabled: settings.dailyScheduleEnabled,
      scheduledTimeIst: `${String(settings.dailyScheduleHourIst).padStart(2, '0')}:${String(settings.dailyScheduleMinuteIst).padStart(2, '0')} IST`,
      nextExecutionIst: computeNextIstRun(
        settings.dailyScheduleHourIst,
        settings.dailyScheduleMinuteIst,
      ),
      isLockedRunning: this.runningLocks.has(workspaceId),
      hostingNotice:
        'Scheduler runs persistently inside the VYNTRIX backend process independent of any browser tab. When self-hosted locally, the host machine and API process must remain powered on.',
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
      jobName: 'VYNTRIX Daily Autonomous Build',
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
      const existingApps = this.store.listApplications(workspaceId);
      const existingNames = existingApps.map((a) => a.name).join(', ');

      const ideaRes = await this.gateway.generateJson<DailyIdeaProposal>({
        temperature: 0.6,
        systemInstruction:
          'You are VYNTRIX Idea Intelligence Agent running the daily 06:00 AM IST autonomous mission. Propose one practical, unique, useful software application not duplicating existing applications.',
        messages: [
          {
            role: 'user',
            content: `Existing applications in portfolio: [${existingNames || 'none'}].\nGenerate one new high-utility web application idea.`,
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

      const app = await this.factory.generateApplication({
        workspaceId,
        appName: ideaRes.data.appName,
        category: ideaRes.data.category,
        prompt: ideaRes.data.prompt,
        autoStartPreview: false,
      });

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

      const refreshedApp = this.store.getApplication(app.id)!;
      const reportMd = [
        `# VYNTRIX Daily Autonomous Engineering Report (${ist.dateIst})`,
        '',
        `- **Trigger:** \`${triggerType}\``,
        `- **Generated Application:** **${refreshedApp.name}** (\`${refreshedApp.slug}\`)`,
        `- **Category:** ${refreshedApp.category}`,
        `- **Build Status:** ${refreshedApp.buildStatus}`,
        `- **Test Status:** ${refreshedApp.testStatus}`,
        `- **Open Defects:** ${refreshedApp.openBugCount}`,
        '',
        '## Idea Evaluation',
        `- **Utility Rationale:** ${ideaRes.data.utilityRationale}`,
        `- **Uniqueness Analysis:** ${ideaRes.data.uniquenessNotes}`,
        '',
        '## Build & Test Verification',
        '```',
        refreshedApp.testLog || refreshedApp.buildLog || 'No logs recorded.',
        '```',
      ].join('\n');

      fs.mkdirSync(this.config.reportsDir, { recursive: true });
      const reportPath = path.join(
        this.config.reportsDir,
        `daily-${ist.dateIst}-${run.id}.md`,
      );
      fs.writeFileSync(reportPath, reportMd, 'utf8');

      const report = this.store.createEngineeringReport({
        workspaceId,
        title: `Daily Autonomous Report (${ist.dateIst}) — ${refreshedApp.name}`,
        reportType: 'daily_autonomous',
        markdown: reportMd,
        metrics: {
          buildStatus: refreshedApp.buildStatus,
          testStatus: refreshedApp.testStatus,
          openBugs: refreshedApp.openBugCount,
        },
        filePath: reportPath,
      });

      const finished = this.store.updateSchedulerRun(run.id, {
        status: 'completed',
        summary: `Generated "${refreshedApp.name}" (build=${refreshedApp.buildStatus}, tests=${refreshedApp.testStatus})`,
        generatedAppId: refreshedApp.id,
        reportId: report.id,
        completedAt: new Date().toISOString(),
      })!;

      this.store.appendExecutionEvent({
        workspaceId,
        sourceType: 'scheduler',
        sourceId: run.id,
        eventType: 'scheduler.mission.completed',
        payload: { appId: refreshedApp.id, reportId: report.id },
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
