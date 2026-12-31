import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runSandboxed, sandboxPlan } from '../src/engine/next-level.js';
import {
  assertProjectAccess,
  dependencySbomScan,
  executeOrchestration,
} from '../src/engine/top12.js';
import { DeployManagerEngine } from '../src/engine/deploy-manager.js';

test('top12-100: sandbox denies child process, outside write and egress; loopback works', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vynth-sandbox-'));
  const script = path.join(root, 'probe.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs';
import cp from 'node:child_process';
import http from 'node:http';
try { cp.execSync('id'); console.log('child:ALLOWED'); } catch { console.log('child:denied'); }
try { fs.writeFileSync(${JSON.stringify(path.join(os.homedir(), '.vynth-outside-probe'))}, 'x'); console.log('write:ALLOWED'); } catch { console.log('write:denied'); }
try { await fetch('https://example.com'); console.log('fetch:ALLOWED'); } catch { console.log('fetch:denied'); }
const server = http.createServer((req, res) => res.end('ok'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
console.log('loopback:' + await (await fetch('http://127.0.0.1:' + server.address().port)).text());
server.close();
`);
  const plan = sandboxPlan('node', [script], { cwd: root, repoRoot: root });
  assert.equal(plan.allowed, true);
  assert.ok(plan.effectiveArgs.includes('--permission'));
  assert.ok(plan.effectiveArgs.some((a) => a.startsWith('--import=') && a.includes('network-guard')));
  assert.equal(sandboxPlan('node', ['-e', '1']).allowed, false);
  assert.equal(sandboxPlan('npm', ['install']).allowed, false);
  assert.equal(sandboxPlan('npm', ['test']).allowed, true);

  const result = await runSandboxed({
    command: 'node', args: [script], cwd: root, repoRoot: root, timeoutMs: 20_000,
  });
  assert.equal(result.ok, true, result.stderrTail);
  assert.match(result.stdoutTail, /child:denied/);
  assert.match(result.stdoutTail, /write:denied/);
  assert.match(result.stdoutTail, /fetch:denied/);
  assert.match(result.stdoutTail, /loopback:ok/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('top12-100: SBOM scan flags non-registry/unpinned and builds CycloneDX', () => {
  const scan = dependencySbomScan([{
    path: 'package.json',
    packageJsonText: JSON.stringify({
      name: 'x',
      dependencies: { a: '1.2.3', b: 'latest', c: 'git+https://example.com/c.git', d: '^2.0.0' },
    }),
  }]);
  assert.equal(scan.sbom.bomFormat, 'CycloneDX');
  assert.equal(scan.components, 4);
  assert.ok(scan.findings.some((f) => f.rule === 'unpinned-dependency'));
  assert.ok(scan.findings.some((f) => f.rule === 'non-registry-dependency'));
  assert.ok(scan.findings.some((f) => f.rule === 'missing-license-field'));
  assert.equal(scan.verdict, 'revise');
});

test('top12-100: orchestration execution requires evidence and hands off', async () => {
  const agents = [
    { slug: 'research-agent', skills: ['research', 'analysis'] },
    { slug: 'software-architect', skills: ['architecture', 'design'] },
    { slug: 'backend-agent', skills: ['backend', 'code'] },
    { slug: 'testing-agent', skills: ['testing', 'qa'] },
    { slug: 'devops-agent', skills: ['devops', 'deployment', 'release'] },
  ];
  const done = await executeOrchestration('build api', agents, async (task) => ({
    ok: true, summary: `${task.key} complete with proof`, evidence: [`evidence:${task.key}`],
  }));
  assert.equal(done.completed, true);
  assert.equal(done.results.length, 5);
  assert.ok(done.handoffs.length >= 1);

  const noEvidence = await executeOrchestration('build api', agents, async () => ({
    ok: true, summary: 'trust me', evidence: [],
  }));
  assert.equal(noEvidence.completed, false);
  assert.equal(noEvidence.results[0].ok, false);
});

test('top12-100: project guard and cloud rollback hold are honest', async () => {
  assert.throws(
    () => assertProjectAccess({ workspaceId: 'ws-a' }, 'ws-b'),
    /Cross-project access denied/,
  );
  const store: any = {
    getApplication: () => ({
      id: 'app1', workspaceId: 'ws-a', slug: 'demo',
      buildStatus: 'passed', testStatus: 'passed',
    }),
    listDeploymentTargets: () => [],
    upsertDeploymentTarget: (p: any) => ({ id: 'dep1', ...p }),
    appendExecutionEvent: () => undefined,
    getWorkspaceSettings: () => ({}),
  };
  const manager = new DeployManagerEngine(store, { stopApp: async () => null } as any, {} as any);
  await assert.rejects(
    manager.deployApplication({ workspaceId: 'ws-b', applicationId: 'app1', provider: 'render' }),
    /Cross-project access denied/,
  );
  delete process.env.RENDER_ROLLBACK_HOOK_URL;
  const held = await manager.rollbackApplication({
    workspaceId: 'ws-a', applicationId: 'app1', provider: 'render',
  });
  assert.equal(held.status, 'failed');
  assert.match(held.note, /Rollback held/);
});
