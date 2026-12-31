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

const PREVIEW_PORT_MIN = 4410;
const PREVIEW_PORT_MAX = 4499;
const MAX_CONCURRENT_PREVIEWS = 3;

interface RunningProcess {
  appId: string;
  port: number;
  /** Ownership token for the port reservation (see reservedPorts). */
  token: object;
  proc: ChildProcess;
  logs: string[];
  expiry?: NodeJS.Timeout;
  exited: boolean;
  spawnError?: Error;
}

/** One in-flight startApp call, from synchronous reservation to settle. */
interface LaunchState {
  appId: string;
  token: object;
  port: number | null;
  cancelled: boolean;
  record?: RunningProcess;
}

export interface AppRunnerDeps {
  /** SIGTERM -> SIGKILL escalation delay for stopApp/stopAll. */
  killEscalationMs?: number;
  /** Health-check budget for a starting preview. */
  healthTimeoutMs?: number;
  /** Preview lifetime cap. */
  previewExpiryMs?: number;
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

async function waitForHealth(
  port: number,
  timeoutMs: number,
  shouldAbort: () => boolean,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldAbort()) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(Math.min(1000, Math.max(50, deadline - Date.now()))),
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.ok) return true;
    } catch {
      // retry until deadline / abort
    }
    if (shouldAbort()) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

export class AppRunner {
  private readonly processes = new Map<string, RunningProcess>();
  /**
   * Port reservations, held from the synchronous start of a launch
   * (before any await) until stop/exit/failure. This is the single
   * source of truth for "port taken": running processes and pending
   * launches both hold an entry, keyed by port with a per-launch
   * ownership token so a late exit handler can never release a port
   * that a newer launch has since reserved.
   */
  private readonly reservedPorts = new Map<number, object>();
  /** In-flight launches by appId — dedupe + preview-limit accounting. */
  private readonly pending = new Map<string, { state: LaunchState; promise: Promise<GeneratedApplicationDTO> }>();

  constructor(
    private readonly store: VyntheryxStore,
    private readonly deps: AppRunnerDeps = {},
  ) {}

  private get killEscalationMs(): number { return this.deps.killEscalationMs ?? 3000; }
  private get healthTimeoutMs(): number { return this.deps.healthTimeoutMs ?? 7000; }
  private get previewExpiryMs(): number { return this.deps.previewExpiryMs ?? 30 * 60_000; }

  /** Synchronously reserve the first unreserved port. No await: atomic. */
  private reservePort(state: LaunchState, exclude: Set<number>): number {
    for (let p = PREVIEW_PORT_MIN; p <= PREVIEW_PORT_MAX; p++) {
      if (exclude.has(p) || this.reservedPorts.has(p)) continue;
      this.reservedPorts.set(p, state.token);
      state.port = p;
      return p;
    }
    throw new Error(
      `No free preview ports available in range ${PREVIEW_PORT_MIN}-${PREVIEW_PORT_MAX}.`,
    );
  }

  /** Release a reservation only if this launch still owns it. */
  private releasePort(port: number | null, token: object): void {
    if (port !== null && this.reservedPorts.get(port) === token) {
      this.reservedPorts.delete(port);
    }
  }

  startApp(appId: string): Promise<GeneratedApplicationDTO> {
    try {
      return this.startAppSync(appId);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Everything up to the launch promise is synchronous — in
   * particular the pending entry and the port reservation exist
   * before any await anywhere, so concurrent startApp calls (same
   * app, different apps, limit accounting) cannot race each other.
   * The only remaining port race is against processes outside this
   * runner, handled by probing the reserved port before spawn.
   */
  private startAppSync(appId: string): Promise<GeneratedApplicationDTO> {
    const app = this.store.getApplication(appId);
    if (!app) throw new Error(`Application "${appId}" not found.`);

    // Same app already starting: join that launch, never spawn twice.
    const inFlight = this.pending.get(appId);
    if (inFlight) return inFlight.promise;

    const existing = this.processes.get(appId);
    if (existing && !existing.exited) {
      return Promise.resolve(app);
    }

    // Pending launches count toward the limit, not just running ones.
    const activeAppIds = new Set([...this.processes.keys(), ...this.pending.keys()]);
    if (activeAppIds.size >= MAX_CONCURRENT_PREVIEWS) {
      throw new Error('Preview limit reached (3 concurrent generated apps).');
    }

    let entryFile: string;
    try { entryFile = safeResolveWithin(app.rootPath, 'server.mjs'); }
    catch { throw new Error('Unsafe application entrypoint path.'); }
    if (!fs.existsSync(entryFile)) {
      this.store.updateApplication(appId, { deploymentStatus: 'failed' });
      throw new Error('Missing server.mjs entrypoint.');
    }

    const state: LaunchState = {
      appId, token: {}, port: null, cancelled: false,
    };
    this.reservePort(state, new Set());
    const promise = this.launch(app, entryFile, state).finally(() => {
      if (this.pending.get(appId)?.state === state) this.pending.delete(appId);
    });
    // Registered in the same synchronous tick as the reservation,
    // before launch() reaches its first await.
    this.pending.set(appId, { state, promise });
    return promise;
  }

  private async launch(
    app: GeneratedApplicationDTO,
    entryFile: string,
    state: LaunchState,
  ): Promise<GeneratedApplicationDTO> {
    const appId = app.id;
    try {
      // Probe the reserved port; if an external process holds it,
      // release + reserve the next candidate with no await in
      // between, so no concurrent launch can take either port.
      const tried = new Set<number>();
      for (;;) {
        if (state.cancelled) throw new Error('Preview start cancelled.');
        const candidate = state.port!;
        if (await isPortFree(candidate)) {
          if (state.cancelled) throw new Error('Preview start cancelled.');
          break;
        }
        tried.add(candidate);
        this.releasePort(candidate, state.token);
        state.port = null;
        if (state.cancelled) throw new Error('Preview start cancelled.');
        this.reservePort(state, tried);
      }
      const port = state.port!;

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

      const record: RunningProcess = {
        appId, port, token: state.token, proc, logs, exited: false,
      };
      state.record = record;
      proc.stdout?.on('data', appendLog);
      proc.stderr?.on('data', appendLog);

      this.processes.set(appId, record);

      proc.once('error', (err) => {
        record.spawnError = err;
        appendLog(`spawn error: ${err.message}`);
      });
      proc.once('exit', (code) => {
        record.exited = true;
        if (record.expiry) clearTimeout(record.expiry);
        this.releasePort(record.port, record.token);
        // Only the current record may update store state: if this
        // process was stopped and the app restarted, the old exit
        // must not clobber the new launch.
        if (this.processes.get(appId) !== record) return;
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

      const healthy = await waitForHealth(
        port,
        this.healthTimeoutMs,
        () => state.cancelled || record.exited || record.spawnError !== undefined,
      );
      if (state.cancelled) throw new Error('Preview start cancelled.');
      if (!healthy || record.exited || record.spawnError) {
        throw new Error(
          `App failed health check on port ${port}. Logs:\n${logs.join('\n')}`,
        );
      }

      // Preview lifetime cap starts once healthy (a slow boot under
      // load must not cancel its own launch): generated code never
      // runs forever on the host.
      record.expiry = setTimeout(() => { void this.stopApp(appId); }, this.previewExpiryMs);
      record.expiry.unref();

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
    } catch (err) {
      // Failure / cancellation: release everything this launch held.
      const record = state.record;
      if (record) {
        if (record.expiry) clearTimeout(record.expiry);
        if (this.processes.get(appId) === record) this.processes.delete(appId);
        if (!record.exited) this.killTree(record.proc, 'SIGKILL');
      }
      this.releasePort(state.port, state.token);
      state.port = null;
      if (!state.cancelled) {
        this.store.updateApplication(appId, {
          deploymentStatus: 'failed',
          previewPort: null,
          previewUrl: null,
        });
      }
      throw err;
    }
  }

  async stopApp(appId: string): Promise<GeneratedApplicationDTO | null> {
    // Cancelling a pending launch: it checks `cancelled` after every
    // await and will not spawn / will not mark itself running.
    const inFlight = this.pending.get(appId);
    if (inFlight) inFlight.state.cancelled = true;

    const running = this.processes.get(appId);
    if (running) {
      if (running.expiry) clearTimeout(running.expiry);
      if (!running.exited) {
        this.killTree(running.proc, 'SIGTERM');
        this.scheduleKillEscalation(running);
      }
      this.processes.delete(appId);
      this.releasePort(running.port, running.token);
    } else if (inFlight) {
      // Still probing, no process yet: free the reservation now; the
      // cancelled launch's own release is token-checked and no-ops.
      this.releasePort(inFlight.state.port, inFlight.state.token);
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

  /** SIGKILL the whole process group if SIGTERM did not end it. */
  private scheduleKillEscalation(record: RunningProcess): void {
    const timer = setTimeout(() => {
      if (!record.exited) this.killTree(record.proc, 'SIGKILL');
    }, this.killEscalationMs);
    timer.unref();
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

  /**
   * Shutdown: cancel pending launches, clear every expiry timer, and
   * SIGTERM each preview's whole process group with SIGKILL
   * escalation (previously a bare proc.kill() left group members and
   * SIGTERM-ignoring apps alive, and expiry timers armed).
   */
  stopAll(): void {
    for (const { state } of this.pending.values()) {
      state.cancelled = true;
    }
    for (const running of this.processes.values()) {
      if (running.expiry) clearTimeout(running.expiry);
      if (!running.exited) {
        this.killTree(running.proc, 'SIGTERM');
        this.scheduleKillEscalation(running);
      }
      this.releasePort(running.port, running.token);
    }
    this.processes.clear();
    for (const { state } of this.pending.values()) {
      this.releasePort(state.port, state.token);
    }
    // Shutdown semantics: no reservation survives stopAll. A settling
    // cancelled launch releases by token, so it cannot free a port a
    // post-stopAll launch has since reserved.
    this.reservedPorts.clear();
  }
}
