import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { GeneratedApplicationDTO } from '@vyntheryx/shared';
import type { VyntheryxStore } from '../db/repositories.js';
import { buildChildEnv } from '../security/child-env.js';
import { fetchPublicUrl, readResponseTextCapped } from '../security/ssrf.js';
import { redactSecrets, safeResolveWithin } from '../security/validation.js';
import { nodeSandboxArgs } from '../security/sandbox-guard.js';

interface RunningProcess {
  appId: string;
  port: number;
  proc: ChildProcess;
  logs: string[];
  expiry?: NodeJS.Timeout;
}

async function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, '127.0.0.1');
  });
}

async function allocatePort(usedPorts: Set<number>): Promise<number> {
  for (let p = 4410; p <= 4499; p++) {
    if (usedPorts.has(p)) continue;
    if (await isPortFree(p)) return p;
  }
  throw new Error('No free preview ports available in range 4410-4499.');
}

async function waitForHealth(port: number, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

export class AppRunner {
  private readonly processes = new Map<string, RunningProcess>();

  constructor(private readonly store: VyntheryxStore) {}

  async startApp(appId: string): Promise<GeneratedApplicationDTO> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error(`Application "${appId}" not found.`);

    const existing = this.processes.get(appId);
    if (existing && !existing.proc.killed) {
      return app;
    }

    if (this.processes.size >= 3) throw new Error('Preview limit reached (3 concurrent generated apps).');
    let entryFile: string;
    try { entryFile = safeResolveWithin(app.rootPath, 'server.mjs'); }
    catch { throw new Error('Unsafe application entrypoint path.'); }
    if (!fs.existsSync(entryFile)) {
      this.store.updateApplication(appId, {
        deploymentStatus: 'failed',
      });
      throw new Error('Missing server.mjs entrypoint.');
    }

    const used = new Set(Array.from(this.processes.values()).map((r) => r.port));
    const port = await allocatePort(used);

    const logs: string[] = [];
    const appendLog = (chunk: Buffer | string) => {
      const text = redactSecrets(chunk.toString()).trim();
      if (!text) return;
      logs.push(...text.split('\n'));
      if (logs.length > 200) logs.splice(0, logs.length - 200);
    };

    const proc = spawn(process.execPath, [
      ...nodeSandboxArgs({
        readPaths: [app.rootPath],
        writePaths: [app.rootPath, process.env.TMPDIR || '/tmp'],
        heapMb: 256,
      }),
      entryFile,
    ], {
      cwd: app.rootPath,
      detached: process.platform !== 'win32',
      // Allowlist env only: generated apps never see host secrets.
      env: buildChildEnv({
        PORT: String(port),
        HOST: '127.0.0.1',
        DB_PATH: path.join(app.rootPath, 'app-data.db'),
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    proc.stdout?.on('data', appendLog);
    proc.stderr?.on('data', appendLog);

    const record: RunningProcess = { appId, port, proc, logs };
    // Preview lifetime cap: generated code never runs forever on the host.
    record.expiry = setTimeout(() => { void this.stopApp(appId); }, 30 * 60_000);
    record.expiry.unref();
    this.processes.set(appId, record);

    proc.once('exit', (code) => {
      if (record.expiry) clearTimeout(record.expiry);
      this.processes.delete(appId);
      const latest = this.store.getApplication(appId);
      if (latest && latest.deploymentStatus === 'running_local') {
        this.store.updateApplication(appId, {
          deploymentStatus: code === 0 ? 'not_deployed' : 'failed',
          previewPort: null,
          previewUrl: null,
        });
      }
    });

    const healthy = await waitForHealth(port, 7000);
    if (!healthy) {
      if (record.expiry) clearTimeout(record.expiry);
      this.killTree(proc, 'SIGKILL');
      this.processes.delete(appId);
      const updated = this.store.updateApplication(appId, {
        deploymentStatus: 'failed',
        previewPort: null,
        previewUrl: null,
      })!;
      throw new Error(
        `App failed health check on port ${port}. Logs:\n${logs.join('\n')}`,
      );
    }

    const previewUrl = `http://127.0.0.1:${port}`;
    const updated = this.store.updateApplication(appId, {
      deploymentStatus: 'running_local',
      previewPort: port,
      previewUrl,
    })!;

    this.store.appendExecutionEvent({
      workspaceId: app.workspaceId,
      sourceType: 'factory',
      sourceId: appId,
      eventType: 'app.preview.started',
      payload: { port, previewUrl },
    });

    return updated;
  }

  async stopApp(appId: string): Promise<GeneratedApplicationDTO | null> {
    const running = this.processes.get(appId);
    if (running) {
      if (running.expiry) clearTimeout(running.expiry);
      this.killTree(running.proc, 'SIGTERM');
      setTimeout(() => this.killTree(running.proc, 'SIGKILL'), 3000).unref();
      this.processes.delete(appId);
    }
    const updated = this.store.updateApplication(appId, {
      deploymentStatus: 'not_deployed',
      previewPort: null,
      previewUrl: null,
    });
    if (updated) {
      this.store.appendExecutionEvent({
        workspaceId: updated.workspaceId,
        sourceType: 'factory',
        sourceId: appId,
        eventType: 'app.preview.stopped',
        payload: {},
      });
    }
    return updated;
  }

  private killTree(proc: ChildProcess, signal: NodeJS.Signals): void {
    try {
      if (process.platform !== 'win32' && proc.pid) process.kill(-proc.pid, signal);
      else proc.kill(signal);
    } catch { try { proc.kill(signal); } catch { /* already gone */ } }
  }

  getLogs(appId: string): string[] {
    return [...(this.processes.get(appId)?.logs ?? [])];
  }

  async triggerDeployWebhook(appId: string): Promise<{
    ok: boolean;
    message: string;
  }> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error('Application not found.');
    const settings = this.store.getWorkspaceSettings(app.workspaceId);
    if (!settings.deployWebhookUrl) {
      return {
        ok: false,
        message:
          'No external Deploy Webhook URL configured in Intelligence Settings. Local isolated preview is available instead.',
      };
    }

    // Operator-configured URL is still SSRF-checked (DNS + IP ranges,
    // per-redirect revalidation): a stored webhook must not be usable
    // to POST into loopback/metadata/internal services.
    let res: Response;
    try {
      ({ res } = await fetchPublicUrl(settings.deployWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'VYNTHERYX',
          application: {
            id: app.id,
            name: app.name,
            slug: app.slug,
            githubRepo: app.githubRepo,
            buildStatus: app.buildStatus,
            testStatus: app.testStatus,
          },
        }),
        signal: AbortSignal.timeout(10000),
      }));
    } catch (err) {
      return {
        ok: false,
        message: `Deploy webhook refused/failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!res.ok) {
      const body = (await readResponseTextCapped(res, 8192).catch(() => ({ text: '' }))).text;
      return {
        ok: false,
        message: `Deploy webhook failed (${res.status}): ${body || res.statusText}`,
      };
    }

    await readResponseTextCapped(res, 8192).catch(() => undefined);
    this.store.updateApplication(appId, { deploymentStatus: 'deployed' });
    this.store.appendExecutionEvent({
      workspaceId: app.workspaceId,
      sourceType: 'factory',
      sourceId: appId,
      eventType: 'app.deploy.webhook_triggered',
      payload: { status: res.status },
    });
    return {
      ok: true,
      message: `Deploy webhook succeeded (HTTP ${res.status}).`,
    };
  }

  stopAll(): void {
    for (const running of this.processes.values()) {
      try {
        running.proc.kill();
      } catch {
        // ignore
      }
    }
    this.processes.clear();
  }
}
