import dns from 'node:dns';
import net from 'node:net';
import { buildApp } from './app.js';
import { logEvent } from './observability.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

async function main() {
  const { app, runtime } = await buildApp();
  const { host, port } = runtime.config;

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logEvent('info', 'shutdown_started', { signal });
    // Hard stop if connections/jobs do not drain in time (hosting
    // platforms send SIGKILL shortly after SIGTERM).
    const force = setTimeout(() => {
      logEvent('error', 'shutdown_forced', { signal });
      process.exit(1);
    }, 10_000);
    force.unref();
    app
      .close()
      .then(() => {
        clearTimeout(force);
        logEvent('info', 'shutdown_complete', { signal });
        process.exit(0);
      })
      .catch((err) => {
        logEvent('error', 'shutdown_failed', { error: err instanceof Error ? err.message : String(err) });
        process.exit(1);
      });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  await app.listen({ host, port });
  logEvent('info', 'server_listening', {
    host,
    port,
    environment: runtime.config.nodeEnv,
    schedulerEnabled: runtime.config.scheduler.enabled,
    healthPath: '/api/v1/health',
  });
}

main().catch((err) => {
  logEvent('error', 'server_start_failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
