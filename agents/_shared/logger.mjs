// Structured JSON logging with one correlationId per run (issues #54/#56).
//
// The correlationId lives in an AsyncLocalStorage context so it propagates
// loader -> CLI -> validation without threading a parameter through every
// call. The shared CLI opens the context for each run: `--trace-id <id>`
// (or `--trace-id=<id>`) is honoured, otherwise a UUID is auto-generated.
//
// Log lines are single-line JSON written to stderr by default, because
// stdout is the agent CLI's JSON result channel and must stay parseable.
// Outside a correlation context (library use, unit tests, the daily sweep)
// loggers stay silent unless VYNTHERYX_LOG=1, so importing shared modules
// never spams a host process. A custom sink can be injected for tests.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const context = new AsyncLocalStorage();

export function createCorrelationId() {
  return randomUUID();
}

export function getCorrelationId() {
  return context.getStore()?.correlationId ?? null;
}

/** Run fn (sync or async) with correlationId active for everything it calls. */
export function withCorrelationId(correlationId, fn) {
  const id = typeof correlationId === 'string' && correlationId.trim()
    ? correlationId.trim()
    : createCorrelationId();
  return context.run({ correlationId: id }, fn);
}

/**
 * Extract `--trace-id <id>` / `--trace-id=<id>` from an argv list.
 * Returns { traceId, rest } where rest is argv without the flag, or
 * { traceId: null, rest: argv } when the flag is absent. Throws when the
 * flag is present but its value is missing or looks like another flag.
 */
export function parseTraceIdFlag(argv) {
  const rest = [];
  let traceId = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--trace-id') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new Error('--trace-id requires a value');
      }
      traceId = value;
      i += 1;
    } else if (arg.startsWith('--trace-id=')) {
      const value = arg.slice('--trace-id='.length);
      if (!value) throw new Error('--trace-id requires a value');
      traceId = value;
    } else {
      rest.push(arg);
    }
  }
  return { traceId, rest };
}

function defaultSink(line) {
  process.stderr.write(`${line}\n`);
}

/**
 * Logger for one shared module. Every emitted line is JSON carrying the
 * active correlationId (auto-generated and remembered for the process when
 * VYNTHERYX_LOG=1 forces logging outside a context).
 */
export function createLogger(moduleName, { sink = defaultSink } = {}) {
  const emit = (level, msg, fields = {}) => {
    const correlationId = getCorrelationId();
    if (!correlationId && process.env.VYNTHERYX_LOG !== '1') return;
    const entry = {
      ts: new Date().toISOString(),
      level,
      module: moduleName,
      correlationId: correlationId ?? createCorrelationId(),
      msg,
      ...fields,
    };
    sink(JSON.stringify(entry));
  };
  return {
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
  };
}
