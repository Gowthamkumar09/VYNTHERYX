import dns from 'node:dns';
import net from 'node:net';
import { buildApp } from './app.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

async function main() {
  const { app, runtime } = await buildApp();
  const { host, port } = runtime.config;

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down gracefully...`);
    // Hard stop if connections/jobs do not drain in time (hosting
    // platforms send SIGKILL shortly after SIGTERM).
    const force = setTimeout(() => {
      console.error('[server] graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, 10_000);
    force.unref();
    app
      .close()
      .then(() => {
        clearTimeout(force);
        console.log('[server] shutdown complete');
        process.exit(0);
      })
      .catch((err) => {
        console.error('[server] error during shutdown:', err);
        process.exit(1);
      });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  await app.listen({ host, port });
  console.log(
    `VYNTHERYX listening at http://${host}:${port} ` +
      `(env=${runtime.config.nodeEnv}, ` +
      `scheduler=${runtime.config.scheduler.enabled ? 'on' : 'off'}, ` +
      `health=/api/v1/health)`,
  );
}

main().catch((err) => {
  console.error('Failed to start VYNTHERYX:', err);
  process.exit(1);
});
