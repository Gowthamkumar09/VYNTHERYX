import dns from 'node:dns';
import net from 'node:net';
import { createRuntime } from './app.js';

dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

async function runCliDaily() {
  const rt = createRuntime({ disableScheduler: true });
  try {
    const ws = rt.store.listWorkspaces()[0];
    if (!ws) throw new Error('No workspace initialized.');

    if (!rt.gateway.hasConfiguredProvider()) {
      console.log(
        'VYNTRIX Daily CLI: No AI provider key configured in environment or database. Skipping AI synthesis.',
      );
      process.exit(0);
    }

    const globalResult = await rt.globalIntel
      .discoverAndEvaluate(ws.id, { forceScan: true, executeTop: true })
      .catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      }));

    const report = await rt.dailyEngineering.runDailyWorkflow(ws.id, 'cli', 10);
    console.log(
      JSON.stringify(
        {
          globalDiscovery: globalResult,
          reportId: report.id,
          status: report.status,
          runDateIst: report.runDateIst,
          commitsVerified: report.commitsVerified,
          targetCommits: report.targetCommits,
          reposInspected: report.reposInspected,
        },
        null,
        2,
      ),
    );
  } finally {
    rt.close();
  }
}

runCliDaily().catch((err) => {
  console.error('VYNTRIX Daily CLI failed:', err);
  process.exit(1);
});
