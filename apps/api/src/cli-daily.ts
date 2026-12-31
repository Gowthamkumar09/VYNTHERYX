import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRuntime, type VyntheryxRuntime } from './app.js';
import {
  dailyRunOutcome,
  shouldCommitDailyReport,
} from './engine/daily-engineering.js';
import {
  checkPatchGuardrails,
  formatGuardrailViolations,
} from './engine/patch-guardrails.js';
import {
  AppRepoPublisher,
  type PublishAppRepoResult,
} from './engine/app-repo-publisher.js';
import { upsertGeneratedRepoRow } from './engine/generated-repos-readme.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

function listAppFiles(rootDir: string, appRoot: string): string[] {
  const skip = new Set(['node_modules', '.git', 'dist', 'build', 'out', '__pycache__']);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  };
  walk(appRoot);
  return out.filter((rel) => rel && !rel.startsWith('..'));
}

/**
 * Generated applications were previously only written to the ephemeral
 * Actions runner disk. Commit a verified generated app to main so the run
 * actually ships it. Returns a commit URL or null (with reason logged).
 */
async function commitGeneratedApp(
  rt: VyntheryxRuntime,
  workspaceId: string,
  executedAppId: string | null | undefined,
): Promise<{ commitUrl: string | null; appRepoNote: string | null }> {
  if (!executedAppId || !shouldCommitDailyReport()) {
    return { commitUrl: null, appRepoNote: null };
  }
  const app = rt.store.getApplication(executedAppId);
  if (!app) return { commitUrl: null, appRepoNote: null };
  if (app.buildStatus !== 'passed' || app.testStatus !== 'passed') {
    console.error(
      `VYNTHERYX Daily CLI: generated app ${app.name} not committed (build=${app.buildStatus}, test=${app.testStatus}).`,
    );
    return { commitUrl: null, appRepoNote: null };
  }
  const files = listAppFiles(rt.config.rootDir, app.rootPath);
  if (files.length === 0) return { commitUrl: null, appRepoNote: null };
  const guardrails = checkPatchGuardrails(
    files.map((rel) => ({
      relativePath: rel,
      content: fs.readFileSync(path.join(rt.config.rootDir, rel), 'utf8'),
    })),
  );
  if (!guardrails.ok) {
    console.error(
      `VYNTHERYX Daily CLI: generated app ${app.name} blocked by patch guardrails: ${formatGuardrailViolations(guardrails)}`,
    );
    return { commitUrl: null, appRepoNote: null };
  }
  const mainRepoFullName = rt.ecosystem.getMainRepoFullName(workspaceId);
  const res = await rt.ecosystem.commitPushAndVerify({
    workspaceId,
    repoPath: rt.config.rootDir,
    repoFullName: mainRepoFullName,
    filesToStage: files,
    commitMessage: `feat(apps): add autonomously built ${app.slug}`,
  });
  console.log(
    `VYNTHERYX Daily CLI: generated app committed: ${res.commitUrl} (verified=${res.verifiedOnGithub})`,
  );
  if (!res.verifiedOnGithub) return { commitUrl: null, appRepoNote: null };

  // Opt-in: also publish the verified app as its own public repo
  // owner/<slug>. Never fails the run; skipped reasons go in the report.
  const appPrefix = `${path
    .relative(rt.config.rootDir, app.rootPath)
    .replace(/\\/g, '/')}/`;
  const publisher = new AppRepoPublisher(rt.config.appRepos);
  const published: PublishAppRepoResult = await publisher.publish({
    owner: rt.config.appRepos.owner || mainRepoFullName.split('/')[0],
    slug: app.slug,
    name: app.name,
    description: app.description,
    topics: [app.category, ...app.techStack],
    language: app.language,
    buildStatus: app.buildStatus,
    testStatus: app.testStatus,
    expectedFiles: files
      .filter((rel) => rel.startsWith(appPrefix))
      .map((rel) => rel.slice(appPrefix.length)),
    files: files
      .filter((rel) => rel.startsWith(appPrefix))
      .map((rel) => ({
        path: rel.slice(appPrefix.length),
        content: fs.readFileSync(path.join(rt.config.rootDir, rel), 'utf8'),
      })),
  });
  const appRepoNote =
    published.status === 'skipped'
      ? `\`${app.slug}\`: ${published.reason}`
      : `\`${app.slug}\`: ${published.repoUrl} (${published.reason})`;
  console.log(`VYNTHERYX Daily CLI: app repo: ${appRepoNote}`);

  // Auto-add the new repo to the README table, only on successful
  // publish. Never fails the run: a README commit failure is logged and
  // the next successful publish re-upserts the row.
  if (published.status !== 'skipped') {
    try {
      const readmePath = path.join(rt.config.rootDir, 'README.md');
      const createdDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date());
      const updated = upsertGeneratedRepoRow(
        fs.readFileSync(readmePath, 'utf8'),
        {
          slug: app.slug,
          repoUrl: published.repoUrl,
          description: app.description || app.name,
          createdDate,
        },
      );
      fs.writeFileSync(readmePath, updated);
      const readmeCommit = await rt.ecosystem.commitPushAndVerify({
        workspaceId,
        repoPath: rt.config.rootDir,
        repoFullName: mainRepoFullName,
        filesToStage: ['README.md'],
        commitMessage: `docs(readme): add ${app.slug} to VYNTHERYX-created repositories`,
      });
      console.log(
        `VYNTHERYX Daily CLI: README generated-repos table updated: ${readmeCommit.commitUrl} (verified=${readmeCommit.verifiedOnGithub})`,
      );
    } catch (err) {
      console.error(
        `VYNTHERYX Daily CLI: README table update failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { commitUrl: res.commitUrl, appRepoNote };
}

async function runCliDaily(): Promise<number> {
  const cliStartedAt = Date.now();
  const phase = (msg: string) =>
    console.log(
      `[cli +${Math.floor((Date.now() - cliStartedAt) / 60000)}m${String(Math.floor(((Date.now() - cliStartedAt) % 60000) / 1000)).padStart(2, '0')}s] ${msg}`,
    );
  const rt = createRuntime({ disableScheduler: true });
  try {
    const ws = rt.store.listWorkspaces()[0];
    if (!ws) throw new Error('No workspace initialized.');

    const providerConfigured = rt.gateway.hasConfiguredProvider();
    if (!providerConfigured) {
      const outcome = dailyRunOutcome({
        providerConfigured,
        reportStatus: 'failed',
        commitsVerified: 0,
        reportCommitted: false,
      });
      console.error(`VYNTHERYX Daily CLI: ${outcome.reason}`);
      return outcome.exitCode;
    }

    // Mission/issue engineering FIRST: global discovery + app factory
    // used to burn provider quota and wall-clock before approved
    // missions even started, so missions deferred run after run.
    // This CLI is the 06:00 IST daily run AND the 6-hourly Actions
    // pass, so missions now progress on every pass until done.
    phase('daily engineering start (missions first)');
    const maxTasksRaw = Number(process.env.VYNTHERYX_DAILY_MAX_TASKS);
    const maxTasks =
      Number.isFinite(maxTasksRaw) && maxTasksRaw >= 1
        ? Math.min(10, Math.floor(maxTasksRaw))
        : 10;
    const report = await rt.dailyEngineering.runDailyWorkflow(
      ws.id,
      'cli',
      maxTasks,
      [],
    );
    phase('daily engineering done');

    phase('global discovery + app factory start');
    let globalError: string | null = null;
    const globalResult = await rt.globalIntel
      .discoverAndEvaluate(ws.id, { forceScan: true, executeTop: true })
      .catch((err) => {
        globalError = err instanceof Error ? err.message : String(err);
        console.error(
          `VYNTHERYX Daily CLI: global discovery failed: ${globalError}`,
        );
        return { error: globalError, executedAppId: null };
      });

    let generatedAppCommit: string | null = null;
    let appRepoNote: string | null = null;
    try {
      const generated = await commitGeneratedApp(
        rt,
        ws.id,
        (globalResult as { executedAppId?: string | null }).executedAppId,
      );
      generatedAppCommit = generated.commitUrl;
      appRepoNote = generated.appRepoNote;
    } catch (err) {
      globalError =
        globalError ||
        `generated app commit failed: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`VYNTHERYX Daily CLI: ${globalError}`);
    }
    if (appRepoNote) console.log(`VYNTHERYX Daily CLI: ${appRepoNote}`);
    const outcome = dailyRunOutcome({
      providerConfigured,
      globalError,
      reportStatus: report.status,
      commitsVerified:
        report.commitsVerified + (generatedAppCommit ? 1 : 0),
      reportCommitted: Boolean(report.reportCommitted),
    });
    console.log(
      JSON.stringify(
        {
          globalDiscovery: globalResult,
          generatedAppCommit,
          appRepoNote,
          reportId: report.id,
          status: report.status,
          runDateIst: report.runDateIst,
          commitsVerified: report.commitsVerified,
          reportCommitted: Boolean(report.reportCommitted),
          targetCommits: report.targetCommits,
          reposInspected: report.reposInspected,
          failedOperations: report.failedOperations,
          outcome: outcome.reason,
        },
        null,
        2,
      ),
    );
    if (outcome.exitCode !== 0) {
      console.error(`VYNTHERYX Daily CLI: ${outcome.reason}`);
    }
    return outcome.exitCode;
  } finally {
    rt.close();
  }
}

runCliDaily()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('VYNTHERYX Daily CLI failed:', err);
    process.exit(1);
  });
