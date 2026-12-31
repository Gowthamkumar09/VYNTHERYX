import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type {
  OperatorStateTable,
  OperatorStateTables,
  OperatorStateTombstone,
  VyntheryxStore,
} from '../db/repositories.js';
import { OPERATOR_STATE_TABLES } from '../db/repositories.js';
import { redactSecrets } from '../security/validation.js';
import {
  listTraces,
  restoreTraces,
  type TraceEvent,
} from './next-level.js';

/**
 * Durable operator-state persistence on free infrastructure.
 *
 * Render free disk is ephemeral and the only credential already on the
 * host is a fine-grained GitHub token scoped to Issues read/write on
 * this repo (Mission Control bridge). Contents write-back would need a
 * broader token and would publish operator data in a public repo.
 *
 * So operator state (Memory, Cognitive sessions/steps, ThinkSpaces,
 * Growth rows, observability traces) is snapshotted, secret-scrubbed,
 * gzipped and AES-256-GCM encrypted with a key derived (scrypt) from
 * the operator API token, then stored as chunked comments on one
 * dedicated GitHub issue. The public repo only ever sees ciphertext
 * plus collection counts. Writes happen on the first configured startup
 * (initial snapshot, so persistence is proven before any operator edit)
 * and after operator mutations;
 * hydration merges by id + updated_at with tombstones, so concurrent
 * writers converge instead of clobbering.
 *
 * Honest limits: rotating VYNTHERYX_API_TOKEN makes old snapshots
 * undecryptable (sync again after rotation); GitHub issue comments are
 * not a database — snapshot size is capped and oldest traces/steps/
 * assets are pruned first; a write that fails leaves local state intact
 * and reports the error in persistence status instead of pretending.
 */

export const STATE_VAULT_ISSUE_TITLE =
  '[VYNTHERYX STATE VAULT] encrypted operator state — do not edit';
const PART_MARKER = '<!-- vyntheryx-state-vault-part ';
const MANIFEST_MARKER = '<!-- vyntheryx-state-vault-manifest ';
const CHUNK_CHARS = 45_000;
const MAX_PLAINTEXT_BYTES = 1_500_000;

export interface OperatorStateSnapshot extends OperatorStateTables {
  version: 1;
  exportedAt: string;
  traces: TraceEvent[];
}

export interface StateVaultStatus {
  enabled: boolean;
  configured: boolean;
  repo: string | null;
  issueNumber: number | null;
  issueUrl: string | null;
  revision: string | null;
  lastHydratedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  pending: boolean;
  counts: Record<string, number>;
  note: string;
}

type FetchFn = typeof fetch;

export interface StateVaultDeps {
  store: VyntheryxStore;
  githubToken: string;
  apiToken: string;
  repoFullName: () => string | null;
  secrets?: Array<string | undefined | null>;
  enabled?: boolean;
  fetchFn?: FetchFn;
}

function rowTime(row: Record<string, unknown>): string {
  return String(row.updated_at ?? row.captured_at ?? row.created_at ?? '');
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function snapshotRevision(snapshot: OperatorStateSnapshot): string {
  const { exportedAt: _ignored, ...rest } = snapshot;
  return crypto.createHash('sha256').update(canonical(rest)).digest('hex').slice(0, 32);
}

function scrub(value: unknown, secrets: Array<string | undefined | null>): unknown {
  if (typeof value === 'string') return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((v) => scrub(v, secrets));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/api[_-]?key|secret|password|authorization|encrypted/i.test(k)) continue;
      out[k] = scrub(v, secrets);
    }
    return out;
  }
  return value;
}

export function mergeSnapshots(
  a: OperatorStateSnapshot,
  b: OperatorStateSnapshot,
): OperatorStateSnapshot {
  const tombstones = new Map<string, OperatorStateTombstone>();
  for (const t of [...a.tombstones, ...b.tombstones]) {
    const key = `${t.table}:${t.id}`;
    const prev = tombstones.get(key);
    if (!prev || t.deletedAt > prev.deletedAt) tombstones.set(key, t);
  }
  const tables: OperatorStateTables['tables'] = {};
  for (const table of OPERATOR_STATE_TABLES) {
    const byId = new Map<string, Record<string, unknown>>();
    for (const row of [...(a.tables[table] ?? []), ...(b.tables[table] ?? [])]) {
      const id = String(row.id);
      const prev = byId.get(id);
      if (!prev || rowTime(row) >= rowTime(prev)) byId.set(id, row);
    }
    tables[table] = [...byId.values()]
      .filter((row) => {
        const tomb = tombstones.get(`${table}:${String(row.id)}`);
        return !tomb || tomb.deletedAt < rowTime(row);
      })
      .sort((x, y) => String(x.id).localeCompare(String(y.id)));
  }
  const traceByKey = new Map<string, TraceEvent>();
  for (const trace of [...a.traces, ...b.traces]) {
    const key = `${trace.ts}|${trace.kind}|${trace.agent ?? ''}|${trace.note ?? ''}`;
    traceByKey.set(key, trace);
  }
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    tables,
    tombstones: [...tombstones.values()].sort((x, y) =>
      `${x.table}:${x.id}`.localeCompare(`${y.table}:${y.id}`),
    ),
    traces: [...traceByKey.values()].sort((x, y) => x.ts - y.ts).slice(-1000),
  };
}

function pruneToCap(snapshot: OperatorStateSnapshot): OperatorStateSnapshot {
  const size = () => Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  const pruneTables: OperatorStateTable[] = [
    'growth_assets',
    'growth_analytics',
    'cognitive_steps',
    'thinkspace_lab_sessions',
    'growth_campaigns',
  ];
  while (size() > MAX_PLAINTEXT_BYTES && snapshot.traces.length > 0) {
    snapshot.traces.splice(0, Math.ceil(snapshot.traces.length / 4));
  }
  for (const table of pruneTables) {
    while (size() > MAX_PLAINTEXT_BYTES && (snapshot.tables[table]?.length ?? 0) > 0) {
      const rows = [...(snapshot.tables[table] ?? [])].sort((x, y) =>
        rowTime(x).localeCompare(rowTime(y)),
      );
      rows.splice(0, Math.max(1, Math.ceil(rows.length / 4)));
      snapshot.tables[table] = rows;
    }
  }
  return snapshot;
}

export function encryptSnapshot(
  snapshot: OperatorStateSnapshot,
  apiToken: string,
): { salt: string; iv: string; tag: string; ciphertext: string } {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(apiToken, salt, 32, { N: 16384, r: 8, p: 1 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('vyntheryx-state-vault-v1'));
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

export function decryptSnapshot(
  payload: { salt: string; iv: string; tag: string; ciphertext: string },
  apiToken: string,
): OperatorStateSnapshot {
  const key = crypto.scryptSync(
    apiToken,
    Buffer.from(payload.salt, 'base64'),
    32,
    { N: 16384, r: 8, p: 1 },
  );
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64'),
  );
  decipher.setAAD(Buffer.from('vyntheryx-state-vault-v1'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  const plain = zlib.gunzipSync(
    Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, 'base64')),
      decipher.final(),
    ]),
  );
  const parsed = JSON.parse(plain.toString('utf8')) as OperatorStateSnapshot;
  if (parsed.version !== 1 || !parsed.tables) {
    throw new Error('Unsupported state vault snapshot');
  }
  parsed.tombstones ??= [];
  parsed.traces ??= [];
  return parsed;
}

interface VaultManifest {
  version: 1;
  revision: string;
  parentRevision: string | null;
  createdAt: string;
  parts: number;
  salt: string;
  iv: string;
  tag: string;
  counts: Record<string, number>;
}

export class OperatorStateVault {
  private readonly fetchFn: FetchFn;
  private tombstones: OperatorStateTombstone[] = [];
  private issueNumber: number | null = null;
  private issueUrl: string | null = null;
  private revision: string | null = null;
  private lastHydratedAt: string | null = null;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private counts: Record<string, number> = {};
  private queue: Promise<unknown> = Promise.resolve();
  private debounce: NodeJS.Timeout | null = null;
  private pending = false;
  private hydratedOnce = false;

  constructor(private readonly deps: StateVaultDeps) {
    this.fetchFn = deps.fetchFn ?? fetch;
  }

  get enabled(): boolean {
    return this.deps.enabled !== false;
  }

  get configured(): boolean {
    return Boolean(this.enabled && this.deps.githubToken && this.deps.apiToken);
  }

  status(): StateVaultStatus {
    return {
      enabled: this.enabled,
      configured: this.configured,
      repo: this.deps.repoFullName(),
      issueNumber: this.issueNumber,
      issueUrl: this.issueUrl,
      revision: this.revision,
      lastHydratedAt: this.lastHydratedAt,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      pending: this.pending,
      counts: this.counts,
      note: this.configured
        ? 'Operator state is AES-256-GCM encrypted and stored as chunked comments on a dedicated GitHub issue (Issues-scoped token only); the public repo sees ciphertext only. Rotating the operator token makes old snapshots undecryptable.'
        : 'State vault not configured: needs GITHUB_TOKEN (Issues read/write) and VYNTHERYX_API_TOKEN on the host. Operator data then resets with the free host disk.',
    };
  }

  recordTombstone(table: OperatorStateTable, id: string): void {
    this.tombstones = [
      ...this.tombstones.filter((t) => !(t.table === table && t.id === id)),
      { table, id, deletedAt: new Date().toISOString() },
    ].slice(-2000);
  }

  private localSnapshot(): OperatorStateSnapshot {
    const exported = this.deps.store.exportOperatorState(this.tombstones);
    const snapshot: OperatorStateSnapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: exported.tables,
      tombstones: exported.tombstones,
      traces: listTraces(),
    };
    return pruneToCap(
      scrub(snapshot, [
        this.deps.apiToken,
        this.deps.githubToken,
        ...(this.deps.secrets ?? []),
      ]) as OperatorStateSnapshot,
    );
  }

  private applySnapshot(snapshot: OperatorStateSnapshot): void {
    this.tombstones = snapshot.tombstones;
    this.deps.store.importOperatorState(snapshot);
    restoreTraces(snapshot.traces);
    this.counts = Object.fromEntries(
      OPERATOR_STATE_TABLES.map((t) => [t, snapshot.tables[t]?.length ?? 0]),
    );
    this.counts.traces = snapshot.traces.length;
  }

  private async github(pathname: string, init: RequestInit = {}): Promise<unknown> {
    const repo = this.deps.repoFullName();
    if (!repo) throw new Error('GitHub repo not configured');
    const res = await this.fetchFn(`https://api.github.com/repos/${repo}${pathname}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'VYNTHERYX-State-Vault',
        Authorization: `Bearer ${this.deps.githubToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`GitHub state vault HTTP ${res.status}`);
    }
    return res.json();
  }

  private async findIssue(create: boolean): Promise<number | null> {
    if (this.issueNumber) return this.issueNumber;
    const repo = this.deps.repoFullName();
    if (!repo) return null;
    const q = encodeURIComponent(
      `repo:${repo} is:issue in:title "${STATE_VAULT_ISSUE_TITLE}"`,
    );
    const res = await this.fetchFn(
      `https://api.github.com/search/issues?q=${q}&per_page=5`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'VYNTHERYX-State-Vault',
          Authorization: `Bearer ${this.deps.githubToken}`,
        },
      },
    );
    if (!res.ok) throw new Error(`GitHub state vault search HTTP ${res.status}`);
    const data = (await res.json()) as {
      items?: Array<{ number: number; title: string; html_url: string }>;
    };
    const found = (data.items ?? []).find((i) => i.title === STATE_VAULT_ISSUE_TITLE);
    if (found) {
      this.issueNumber = found.number;
      this.issueUrl = found.html_url;
      return found.number;
    }
    if (!create) return null;
    const created = (await this.github('/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: STATE_VAULT_ISSUE_TITLE,
        body:
          'Encrypted operator-state snapshots for VYNTHERYX (Memory, Cognitive, ThinkSpace, Growth, traces).\n\n' +
          'Comments contain AES-256-GCM ciphertext only — no plaintext operator data, no secrets. ' +
          'Do not edit or delete comments: the latest manifest comment is the durable state after a host restart. ' +
          'Deleting this issue deletes that persisted operator state.',
      }),
    })) as { number: number; html_url: string };
    this.issueNumber = created.number;
    this.issueUrl = created.html_url;
    return created.number;
  }

  private async fetchRemote(): Promise<{
    snapshot: OperatorStateSnapshot;
    revision: string;
  } | null> {
    const issue = await this.findIssue(false);
    if (!issue) return null;
    const comments: Array<{ body?: string }> = [];
    let page = 1;
    for (;;) {
      const batch = (await this.github(
        `/issues/${issue}/comments?per_page=100&page=${page}`,
      )) as Array<{ body?: string }>;
      comments.push(...batch);
      if (batch.length < 100 || page >= 20) break;
      page++;
    }
    let manifest: VaultManifest | null = null;
    const parts = new Map<string, string>();
    for (const comment of comments) {
      const body = comment.body ?? '';
      if (body.startsWith(MANIFEST_MARKER)) {
        try {
          manifest = JSON.parse(
            body.slice(body.indexOf('{')),
          ) as VaultManifest;
        } catch {
          /* ignore malformed manifest */
        }
      } else if (body.startsWith(PART_MARKER)) {
        const header = body.slice(0, body.indexOf('\n'));
        const match = header.match(/revision=([a-f0-9]+) part=(\d+)\/(\d+)/);
        if (match) {
          parts.set(
            `${match[1]}:${match[2]}`,
            body.slice(body.indexOf('\n') + 1).trim(),
          );
        }
      }
    }
    if (!manifest) return null;
    const chunks: string[] = [];
    for (let i = 1; i <= manifest.parts; i++) {
      const chunk = parts.get(`${manifest.revision}:${i}`);
      if (!chunk) throw new Error(`State vault snapshot part ${i} missing`);
      chunks.push(chunk);
    }
    const snapshot = decryptSnapshot(
      {
        salt: manifest.salt,
        iv: manifest.iv,
        tag: manifest.tag,
        ciphertext: chunks.join(''),
      },
      this.deps.apiToken,
    );
    if (snapshotRevision(snapshot) !== manifest.revision) {
      throw new Error('State vault snapshot revision mismatch');
    }
    this.counts = manifest.counts;
    return { snapshot, revision: manifest.revision };
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async hydrate(force = false): Promise<StateVaultStatus> {
    if (!this.configured) return this.status();
    if (this.hydratedOnce && !force) return this.status();
    return this.enqueue(async () => {
      try {
        const remote = await this.fetchRemote();
        if (remote) {
          const merged = mergeSnapshots(remote.snapshot, this.localSnapshot());
          this.applySnapshot(merged);
          this.revision = remote.revision;
          if (snapshotRevision(merged) !== remote.revision) {
            this.scheduleSync();
          }
        } else {
          // No snapshot yet: write the initial encrypted snapshot now so
          // a configured host proves GitHub write-back immediately,
          // instead of only after the first operator edit.
          this.scheduleSync();
        }
        this.hydratedOnce = true;
        this.lastHydratedAt = new Date().toISOString();
        this.lastError = null;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
      return this.status();
    });
  }

  scheduleSync(): void {
    if (!this.configured) return;
    this.pending = true;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      void this.syncNow().catch(() => undefined);
    }, 1500);
    this.debounce.unref?.();
  }

  async syncNow(): Promise<StateVaultStatus> {
    if (!this.configured) return this.status();
    if (this.debounce) clearTimeout(this.debounce);
    return this.enqueue(async () => {
      this.pending = true;
      try {
        const remote = await this.fetchRemote();
        const merged = remote
          ? mergeSnapshots(remote.snapshot, this.localSnapshot())
          : this.localSnapshot();
        const revision = snapshotRevision(merged);
        this.applySnapshot(merged);
        if (remote && revision === remote.revision) {
          this.revision = revision;
          this.lastSyncedAt = new Date().toISOString();
          this.lastError = null;
          this.pending = false;
          return this.status();
        }
        const issue = await this.findIssue(true);
        if (!issue) throw new Error('State vault issue unavailable');
        const encrypted = encryptSnapshot(merged, this.deps.apiToken);
        const chunks: string[] = [];
        for (let i = 0; i < encrypted.ciphertext.length; i += CHUNK_CHARS) {
          chunks.push(encrypted.ciphertext.slice(i, i + CHUNK_CHARS));
        }
        for (let i = 0; i < chunks.length; i++) {
          await this.github(`/issues/${issue}/comments`, {
            method: 'POST',
            body: JSON.stringify({
              body:
                `${PART_MARKER}revision=${revision} part=${i + 1}/${chunks.length} -->\n` +
                chunks[i],
            }),
          });
        }
        const counts = Object.fromEntries(
          OPERATOR_STATE_TABLES.map((t) => [t, merged.tables[t]?.length ?? 0]),
        );
        counts.traces = merged.traces.length;
        const manifest: VaultManifest = {
          version: 1,
          revision,
          parentRevision: remote?.revision ?? null,
          createdAt: new Date().toISOString(),
          parts: chunks.length,
          salt: encrypted.salt,
          iv: encrypted.iv,
          tag: encrypted.tag,
          counts,
        };
        await this.github(`/issues/${issue}/comments`, {
          method: 'POST',
          body: JSON.stringify({
            body:
              `${MANIFEST_MARKER}revision=${revision} -->\n` +
              'Encrypted VYNTHERYX operator-state snapshot. Ciphertext parts are in preceding comments; do not edit.\n' +
              JSON.stringify(manifest),
          }),
        });
        this.revision = revision;
        this.counts = counts;
        this.lastSyncedAt = new Date().toISOString();
        this.lastError = null;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      } finally {
        this.pending = false;
      }
      return this.status();
    });
  }
}
