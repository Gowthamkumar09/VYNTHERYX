import dns from 'node:dns';
import net from 'node:net';
import { buildApp } from './app.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

async function main() {
  const { app, runtime } = await buildApp();
  const { host, port } = runtime.config;

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host, port });
  console.log(`VYNTRIX API listening at http://${host}:${port}`);
}

main().catch((err) => {
  console.error('Failed to start VYNTRIX API:', err);
  process.exit(1);
});
