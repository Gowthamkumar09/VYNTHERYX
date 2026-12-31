import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Node permission-model + loopback network guard arguments for
 * generated/untrusted Node code.
 *
 * --permission denies child_process, worker_threads, native addons and
 * filesystem access outside the explicit allowlists. The preloaded
 * network guard blocks DNS/TCP/HTTP/fetch egress to non-loopback hosts.
 * Honest limit: this is still same-kernel process isolation. A native
 * exploit or a future Node permission bypass needs a container/VM,
 * which the free host does not provide.
 */
export function networkGuardPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'network-guard.mjs'), // tsx/dev: src/security
    path.resolve(here, '../../src/security/network-guard.mjs'), // dist/security -> src/security (Docker copies src)
    path.resolve(process.cwd(), 'apps/api/src/security/network-guard.mjs'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

export function nodeSandboxArgs(params: {
  readPaths: string[];
  writePaths: string[];
  heapMb?: number;
}): string[] {
  const guard = networkGuardPath();
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => path.resolve(x)))];
  const reads = uniq([guard, ...params.readPaths]);
  const writes = uniq(params.writePaths);
  return [
    '--permission',
    ...reads.map((p) => `--allow-fs-read=${p}`),
    ...writes.map((p) => `--allow-fs-write=${p}`),
    `--max-old-space-size=${params.heapMb ?? 256}`,
    `--import=${guard}`,
  ];
}

export const SANDBOX_ISOLATION_NOTE =
  'Node permission model (no child/worker/addon, fs allowlist) + loopback-only network guard + stripped env + heap/time/output caps. Still same-kernel process isolation, not a container/VM; hard network/kernel isolation needs a paid/container host.';
