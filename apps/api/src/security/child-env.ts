/**
 * Allowlist environment for child processes that execute generated or
 * otherwise untrusted code (generated apps, their tests, agent verify
 * suites, bot blueprints, daily-engine verification of bot patches).
 *
 * Generated code must never inherit host secrets (provider API keys,
 * GitHub PATs, the operator token, deploy hooks...). The previous code
 * spread `...process.env` into those children, so any generated app or
 * test could read every secret the host holds. Only the boring OS /
 * locale / toolchain variables below pass through; callers add explicit
 * non-secret overrides (PORT/HOST/DB_PATH) themselves.
 *
 * NODE_OPTIONS is deliberately NOT inherited: it can inject code
 * (--require) into every Node child. NODE_TEST_CONTEXT is dropped so a
 * nested `node --test` runs as a fresh suite.
 */
export const CHILD_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'NODE_ENV',
  'CI',
  'JAVA_HOME',
  // Windows toolchain essentials (no secrets among these).
  'SystemRoot',
  'windir',
  'WINDIR',
  'ComSpec',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
] as const;

export function buildChildEnv(
  overrides: Record<string, string> = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of CHILD_ENV_ALLOWLIST) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  env.NO_COLOR = '1';
  for (const [key, value] of Object.entries(overrides)) {
    env[key] = value;
  }
  return env;
}
