# Structured logging (issues #54 / #56)

Shared agent modules log single-line JSON with one `correlationId` per run,
so a multi-agent execution can be traced across modules.

## What works

- `agents/_shared/logger.mjs` — `createLogger(module)`, `withCorrelationId(id, fn)`,
  `getCorrelationId()`, `parseTraceIdFlag(argv)`. The id lives in an
  `AsyncLocalStorage` context, so it propagates loader -> CLI -> validation
  without threading a parameter through every call.
- Every modular agent CLI (`agents/<slug>/src/cli.mjs`, via the shared
  `runAgentCli`) honours `--trace-id <id>` and `--trace-id=<id>` in any
  position. Without the flag a UUID is auto-generated for the run.
- Log lines go to **stderr** as JSON
  (`{ts, level, module, correlationId, msg, ...}`); stdout stays the
  agent's parseable JSON result.
- Instrumented modules: `cli` (start / input validated / done), `loader`
  (manifest loading/loaded), `validation` (manifest validated/invalid).
- Proof: `agents/_shared/test/logging-correlation.test.mjs` executes the
  loader + validation and a real CLI child process, asserting every line
  carries the same correlationId and stdout still parses.

Example:

```bash
node agents/testing-agent/src/cli.mjs --trace-id my-trace-1 '{}'
# stderr: {"ts":"...","level":"info","module":"cli","correlationId":"my-trace-1","msg":"cli.start"}
```

## Honest v1 limits

- Only the shared modules above are instrumented; individual agents' own
  `console.*` calls are not converted yet, and the API server
  (`apps/api`) still uses its existing logging.
- Outside a correlation context (library imports, the daily sweep) loggers
  stay silent unless `VYNTHERYX_LOG=1`, so hosts are not spammed.
- No log shipping/aggregation; lines are for local/CI tracing tools that
  read stderr.
