import fs from 'node:fs';
import path from 'node:path';

/**
 * Shared CLI entrypoint helper for modular VYNTRIX monorepo agents.
 * Reads JSON payload from argv[2] (or stdin when piped) and invokes `runAgent`.
 */
export async function runAgentCli(runAgentFn) {
  let raw = process.argv[2] || '';
  if (!raw && !process.stdin.isTTY) {
    raw = fs.readFileSync(0, 'utf8').trim();
  }
  const input = raw ? JSON.parse(raw) : {};
  const result = await runAgentFn(input);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result && result.status === 'failed') {
    process.exitCode = 1;
  }
}

/**
 * Recursively collects source files excluding build, dependency, git, and DB directories.
 */
export function walkSourceFiles(rootDir, extRegex, maxFiles = 2000) {
  const results = [];
  const skip = new Set(['node_modules', '.git', 'dist', 'data', 'bots-staging', '.next', 'build', 'target', '__pycache__']);
  const walk = (dir) => {
    if (results.length >= maxFiles || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (results.length >= maxFiles) break;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (extRegex.test(entry.name)) {
        results.push(full);
      }
    }
  };
  walk(rootDir);
  return results;
}
