/**
 * Environment for generated/untrusted child processes.
 * Never spread process.env: generated apps and agent tests must not
 * inherit GitHub/provider/operator secrets from the host.
 */
const ALLOWLIST = [
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ',
  'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'USERPROFILE',
] as const;

export function buildChildEnv(
  extra: Record<string, string> = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
  for (const key of ALLOWLIST) {
    if (source[key]) env[key] = source[key];
  }
  // Caller extras are explicit (PORT/HOST/DB_PATH for previews); they win.
  return { ...env, ...extra };
}
