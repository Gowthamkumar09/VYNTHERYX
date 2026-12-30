import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { debuggingRemediation } from '../../_shared/remediation.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const execFileAsync = promisify(execFile);

/**
 * Parse stack frames. Existing shape { file, line, column } is preserved;
 * `functionName` is added only when the trace names one.
 * Handles V8 `at fn (file:line:col)` / `at file:line:col` (incl. Windows
 * drive paths), Python `File "x.py", line N`, and Java `at pkg.C.m(F.java:N)`.
 */
export function parseStackTrace(trace) {
  const frames = [];
  for (const rawLine of String(trace || '').split('\n')) {
    const line = rawLine.trim();
    let m = line.match(/^at\s+(?:(.+?)\s+\()?(.+):(\d+):(\d+)\)?$/);
    if (m) {
      const frame = { file: m[2], line: Number(m[3]), column: Number(m[4]) };
      if (m[1]) frame.functionName = m[1].replace(/^async\s+/, '');
      frames.push(frame);
      continue;
    }
    m = line.match(/^File\s+"([^"]+)",\s+line\s+(\d+)/);
    if (m) {
      frames.push({ file: m[1], line: Number(m[2]), column: 0 });
      continue;
    }
    m = line.match(/^at\s+([\w.$]+)\(([^():]+):(\d+)\)$/);
    if (m) {
      frames.push({ file: m[2], line: Number(m[3]), column: 0, functionName: m[1] });
    }
  }
  return frames;
}

function extractErrorType(text) {
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    // `TypeError: ...`, Node `Error [ERR_MODULE_NOT_FOUND]: ...`,
    // Python/Java `ValueError: ...` / `java.lang.NullPointerException: ...`
    const m = line.match(/^(?:[\w]+\.)*([A-Za-z_$][\w$]*(?:Error|Exception))\s*(?:\[[^\]]+\])?\s*:/);
    if (m) return m[1];
  }
  return null;
}

function extractMessage(text, errorType) {
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || /^at\s/.test(line) || /^File\s+"/.test(line)) continue;
    if (!errorType) return line;
    const m = line.match(
      new RegExp(`(?:^|\\.)${errorType}\\s*(?:\\[[^\\]]+\\])?\\s*:\\s*(.+)$`),
    );
    if (m) return m[1].trim();
  }
  return null;
}

const isAppFrame = (frame) =>
  !frame.file.includes('node_modules') &&
  !frame.file.startsWith('node:') &&
  !frame.file.includes('node:internal') &&
  !/(^|\/)internal\//.test(frame.file) &&
  frame.file !== 'native';

/**
 * Likely-cause class from the trace text. System/transport signals win over
 * the wrapper error type (Node reports `fetch failed` as a TypeError, but
 * the cause is network). Order: rate-limit, timeout, ENOENT, network, then
 * the named JS error classes, else 'unknown' — never guessed beyond that.
 */
function classifyCause(text, errorType) {
  if (/\b429\b|rate[-\s]?limit|too many requests|quota (?:exceeded|exhausted)/i.test(text)) {
    return 'rate-limit';
  }
  if (/\bETIMEDOUT\b|timed?\s?out|deadline exceeded|\bAbortError\b/i.test(text)) {
    return 'timeout';
  }
  if (/\bENOENT\b|no such file or directory/i.test(text)) return 'ENOENT';
  if (
    /\bECONNREFUSED\b|\bECONNRESET\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bEPIPE\b|fetch failed|socket hang up|network (?:error|failure|unreachable)/i.test(text)
  ) {
    return 'network';
  }
  if (errorType === 'TypeError' || errorType === 'ReferenceError' || errorType === 'SyntaxError') {
    return errorType;
  }
  return 'unknown';
}

/**
 * Diagnose one stack trace. `frameless` is honest: a trace with no parseable
 * frames gets frameCount 0 and topAppFrame null, not an invented location.
 */
export function diagnoseStackTrace(trace) {
  const text = String(trace ?? '');
  const frames = parseStackTrace(text);
  const errorType = extractErrorType(text);
  return {
    errorType,
    message: extractMessage(text, errorType),
    likelyCause: classifyCause(text, errorType),
    frames,
    frameCount: frames.length,
    frameless: frames.length === 0,
    topAppFrame: frames.find(isAppFrame) ?? null,
  };
}

function summariseDiagnoses(diagnoses) {
  const byLikelyCause = {};
  for (const d of diagnoses) {
    byLikelyCause[d.likelyCause] = (byLikelyCause[d.likelyCause] ?? 0) + 1;
  }
  return {
    traceCount: diagnoses.length,
    framelessCount: diagnoses.filter((d) => d.frameless).length,
    byLikelyCause,
  };
}

export async function runAgent(input = {}) {
  const file = input.file;
  // `failureTraces` (array, one trace per failure) is the current input;
  // a lone `stackTrace` string is still accepted for older callers. When
  // both are given the array wins, so traces are never double-counted.
  const traces = Array.isArray(input.failureTraces)
    ? input.failureTraces.filter((t) => typeof t === 'string')
    : input.stackTrace
      ? [String(input.stackTrace)]
      : [];
  const diagnoses = traces.map(diagnoseStackTrace);
  const frames = diagnoses.flatMap((d) => d.frames);
  const diagnosis = {
    diagnoses,
    diagnosis: diagnoses[0] ?? null,
    summary: summariseDiagnoses(diagnoses),
  };
  if (!file) {
    const result = { status: 'completed', frames, ...diagnosis };
    if (input.fix) result.fix = debuggingRemediation(diagnoses);
    return result;
  }
  try {
    await execFileAsync(process.execPath, ['--check', file], { timeout: 10000 });
    const result = { status: 'completed', file, syntaxOk: true, frames, ...diagnosis };
    if (input.fix) result.fix = debuggingRemediation(diagnoses);
    return result;
  } catch (err) {
    return {
      status: 'failed',
      file,
      syntaxOk: false,
      error: String(err.stderr || err.message),
      frames,
      ...diagnosis,
    };
  }
}
