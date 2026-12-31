import fs from 'node:fs';
import path from 'node:path';
import type { BugReportDTO } from '@vyntheryx/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { AppConfig } from '../config.js';
import type { VyntheryxStore } from '../db/repositories.js';
import { verifyMultiLanguageApplication } from './app-factory.js';
import { SMALL_SLICE_PROMPT_CONTRACT } from './patch-guardrails.js';
import { safeResolveWithin } from '../security/validation.js';
import {
  fenceUntrustedContent,
  UNTRUSTED_CONTENT_RULE,
} from '../security/prompt-fencing.js';
import { logEvent } from '../observability.js';

interface RepairPatchPlan {
  rootCause: string;
  proposedRepair: string;
  patches: Array<{
    relativePath: string;
    content: string;
  }>;
}

export class BugIntelligenceEngine {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
    private readonly config: AppConfig,
  ) {}

  async scanApplication(appId: string): Promise<{
    applicationId: string;
    buildOk: boolean;
    testOk: boolean;
    bugsDetected: BugReportDTO[];
  }> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error(`Application "${appId}" not found.`);

    const verification = await verifyMultiLanguageApplication(
      app.rootPath,
      app.language || 'nodejs',
    );
    this.store.updateApplication(appId, {
      buildStatus: verification.buildOk ? 'passed' : 'failed',
      buildLog: verification.buildLog,
      testStatus: verification.testOk ? 'passed' : 'failed',
      testLog: verification.testLog,
    });

    const detected: BugReportDTO[] = [];

    if (!verification.buildOk) {
      const bug = this.store.createBugReport({
        workspaceId: app.workspaceId,
        applicationId: app.id,
        applicationName: app.name,
        title: `Build/Syntax Failure in ${app.name}`,
        severity: 'high',
        category: 'build',
        affectedFiles: ['server.mjs', 'package.json'],
        rootCause: 'Detected during static syntax and manifest verification.',
        evidence: verification.buildLog,
        status: 'open',
      });
      this.writeBugReportFile(bug);
      detected.push(bug);
    }

    if (!verification.testOk) {
      const bug = this.store.createBugReport({
        workspaceId: app.workspaceId,
        applicationId: app.id,
        applicationName: app.name,
        title: `Automated Test Regression in ${app.name}`,
        severity: 'high',
        category: 'test_failure',
        affectedFiles: ['server.mjs', 'test/app.test.mjs'],
        rootCause: 'Detected by isolated node:test execution.',
        evidence: verification.testLog,
        status: 'open',
      });
      this.writeBugReportFile(bug);
      detected.push(bug);
    }

    // Also inspect runtime health if claiming to run locally
    if (app.deploymentStatus === 'running_local' && app.previewUrl) {
      try {
        const res = await fetch(`${app.previewUrl}/health`);
        if (!res.ok) {
          const bug = this.store.createBugReport({
            workspaceId: app.workspaceId,
            applicationId: app.id,
            applicationName: app.name,
            title: `Unhealthy Preview Endpoint (${res.status})`,
            severity: 'critical',
            category: 'runtime_health',
            affectedFiles: ['server.mjs'],
            rootCause: `GET /health returned HTTP ${res.status}`,
            evidence: `Endpoint ${app.previewUrl}/health responded with ${res.status}`,
            status: 'open',
          });
          this.writeBugReportFile(bug);
          detected.push(bug);
        }
      } catch (err) {
        const bug = this.store.createBugReport({
          workspaceId: app.workspaceId,
          applicationId: app.id,
          applicationName: app.name,
          title: 'Unreachable Preview Process',
          severity: 'high',
          category: 'runtime_health',
          affectedFiles: ['server.mjs'],
          rootCause: err instanceof Error ? err.message : String(err),
          evidence: `Failed probing ${app.previewUrl}/health`,
          status: 'open',
        });
        this.writeBugReportFile(bug);
        detected.push(bug);
      }
    }

    this.store.appendExecutionEvent({
      workspaceId: app.workspaceId,
      sourceType: 'bug_repair',
      sourceId: app.id,
      eventType: 'bug_scan.completed',
      payload: {
        buildOk: verification.buildOk,
        testOk: verification.testOk,
        bugsDetected: detected.length,
      },
    });

    return {
      applicationId: app.id,
      buildOk: verification.buildOk,
      testOk: verification.testOk,
      bugsDetected: detected,
    };
  }

  /**
   * Autonomous Self-Repair:
   * Preserves last known working snapshots, generates a patch using Debugging Engineer Agent,
   * verifies via real syntax + test execution, and rolls back if verification fails.
   */
  async repairBug(bugId: string): Promise<BugReportDTO> {
    const bug = this.store.getBugReport(bugId);
    if (!bug) throw new Error(`Bug report "${bugId}" not found.`);
    const app = this.store.getApplication(bug.applicationId);
    if (!app) throw new Error(`Application "${bug.applicationId}" not found.`);

    this.store.updateBugReport(bugId, { status: 'analyzing' });

    const filesContent: Record<string, string> = {};
    for (const rel of bug.affectedFiles) {
      try {
        const full = safeResolveWithin(app.rootPath, rel);
        if (fs.existsSync(full)) filesContent[rel] = fs.readFileSync(full, 'utf8').slice(0, 60_000);
      } catch (err) {
        // Traversal/symlink escape: skip the file, but log it — a bug
        // report pointing outside the app root is worth seeing.
        logEvent('warn', 'bug_repair_unsafe_affected_file', {
          bugId,
          file: rel,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const branchName = `repair/${bug.id}`;
    this.store.updateBugReport(bugId, {
      status: 'repairing',
      repairBranch: branchName,
    });

    let patchPlan: RepairPatchPlan;
    try {
      const res = await this.gateway.generateJson<RepairPatchPlan>({
        temperature: 0.1,
        systemInstruction:
          `You are the VYNTHERYX Debugging Engineer Agent. Analyze the failing evidence and source files, identify the exact root cause, and output minimal corrected full file contents to make syntax checks and node:test pass. ${SMALL_SLICE_PROMPT_CONTRACT} ${UNTRUSTED_CONTENT_RULE}`,
        messages: [
          {
            role: 'user',
            content: [
              `Application: ${app.name} (${app.slug})`,
              fenceUntrustedContent(
                'bug-report',
                `Bug Title: ${bug.title}\nEvidence:\n${bug.evidence}`,
                20_000,
              ),
              `\nCurrent Source Files:\n${fenceUntrustedContent('bug-repair-source-files', JSON.stringify(filesContent, null, 2), 60_000)}`,
            ].join('\n'),
          },
        ],
        jsonSchema: {
          type: 'object',
          properties: {
            rootCause: { type: 'string' },
            proposedRepair: { type: 'string' },
            patches: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  relativePath: { type: 'string' },
                  content: { type: 'string' },
                },
                required: ['relativePath', 'content'],
              },
            },
          },
          required: ['rootCause', 'proposedRepair', 'patches'],
        },
      });
      patchPlan = res.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.store.updateBugReport(bugId, {
        status: 'failed',
        verificationLog: `Analysis failed: ${msg}`,
      })!;
    }

    // Snapshot originals before applying patches so last known working files are preserved
    const backups = new Map<string, string | null>();
    try {
      for (const p of patchPlan.patches) {
        let target: string;
        try { target = safeResolveWithin(app.rootPath, p.relativePath); }
        catch { throw new Error(`Unsafe patch path rejected: ${p.relativePath}`); }
        backups.set(
          target,
          fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null,
        );
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, p.content, 'utf8');
      }

      const verify = await verifyMultiLanguageApplication(
        app.rootPath,
        app.language || 'nodejs',
      );
      const log = `${verify.buildLog}\n\n${verify.testLog}`.trim();

      if (verify.buildOk && verify.testOk) {
        this.store.updateApplication(app.id, {
          buildStatus: 'passed',
          buildLog: verify.buildLog,
          testStatus: 'passed',
          testLog: verify.testLog,
        });
        const resolved = this.store.updateBugReport(bugId, {
          rootCause: patchPlan.rootCause,
          proposedRepair: patchPlan.proposedRepair,
          verificationLog: log,
          status: 'resolved',
        })!;
        this.writeBugReportFile(resolved);
        this.store.appendExecutionEvent({
          workspaceId: app.workspaceId,
          sourceType: 'bug_repair',
          sourceId: bug.id,
          eventType: 'bug_repair.resolved',
          payload: { applicationId: app.id, branch: branchName },
        });
        return resolved;
      }

      // Rollback unverified patch! Never keep unverified fixes.
      for (const [target, orig] of backups.entries()) {
        if (orig === null) {
          if (fs.existsSync(target)) fs.unlinkSync(target);
        } else {
          fs.writeFileSync(target, orig, 'utf8');
        }
      }

      const failed = this.store.updateBugReport(bugId, {
        rootCause: patchPlan.rootCause,
        proposedRepair: patchPlan.proposedRepair,
        verificationLog: `Patch rolled back after failing verification:\n${log}`,
        status: 'failed',
      })!;
      this.writeBugReportFile(failed);
      return failed;
    } catch (err) {
      for (const [target, orig] of backups.entries()) {
        if (orig === null) {
          if (fs.existsSync(target)) fs.unlinkSync(target);
        } else {
          fs.writeFileSync(target, orig, 'utf8');
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      return this.store.updateBugReport(bugId, {
        status: 'failed',
        verificationLog: `Repair aborted and rolled back: ${msg}`,
      })!;
    }
  }

  private writeBugReportFile(bug: BugReportDTO): void {
    fs.mkdirSync(this.config.bugReportsDir, { recursive: true });
    const file = path.join(this.config.bugReportsDir, `${bug.id}.md`);
    const md = [
      `# Bug Report: ${bug.title}`,
      '',
      `- **ID:** \`${bug.id}\``,
      `- **Application:** ${bug.applicationName} (\`${bug.applicationId}\`)`,
      `- **Severity:** ${bug.severity}`,
      `- **Status:** ${bug.status}`,
      `- **Affected Files:** ${bug.affectedFiles.join(', ')}`,
      '',
      '## Root Cause',
      bug.rootCause || 'Pending analysis.',
      '',
      '## Evidence',
      '```',
      bug.evidence || 'No evidence logged.',
      '```',
      '',
      bug.proposedRepair ? `## Proposed Repair\n${bug.proposedRepair}\n` : '',
      bug.verificationLog
        ? `## Verification Log\n\`\`\`\n${bug.verificationLog}\n\`\`\`\n`
        : '',
    ].join('\n');
    fs.writeFileSync(file, md, 'utf8');
  }
}
