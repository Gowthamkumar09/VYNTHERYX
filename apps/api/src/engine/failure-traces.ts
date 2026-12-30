/**
 * Real failure traces for the debugging agent.
 *
 * Daily-engine failure sites used to record only `err.message`, so the
 * debugging agent received frameless one-liners and could diagnose
 * nothing. formatFailureTrace keeps the real stack (capped), redacts
 * secret-shaped substrings, and is honest when no stack exists.
 */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b(?:ghp|gho|github_pat|sk|gsk|xai)-[A-Za-z0-9_-]{8,}/g, '[redacted-token]'],
  [/([?&](?:token|api[_-]?key|secret|password)=)[^&\s]+/gi, '$1[redacted]'],
];

export function redactTraceSecrets(text: string): string {
  let out = text;
  for (const [re, sub] of SECRET_PATTERNS) out = out.replace(re, sub);
  return out;
}

export function formatFailureTrace(label: string, err: unknown, maxChars = 2000): string {
  const raw = err instanceof Error
    ? (err.stack && err.stack.includes('\n') ? err.stack : `${err.name}: ${err.message}`)
    : String(err);
  const trace = redactTraceSecrets(raw).slice(0, maxChars);
  return label ? `${label}: ${trace}` : trace;
}

/** True when a trace carries at least one real stack frame. */
export function hasStackFrame(trace: string): boolean {
  return /\n\s+at\s+\S/.test(trace);
}
