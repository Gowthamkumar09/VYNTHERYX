import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCycles, runAgent } from '../src/agent.mjs';

test('detects circular import cycles accurately', async () => {
  const graph = new Map([['a.js', ['b.js']], ['b.js', ['a.js']]]);
  assert.equal(detectCycles(graph).length > 0, true);
  const clean = new Map([['a.js', ['b.js']], ['b.js', []]]);
  assert.equal(detectCycles(clean).length, 0);
  const res = await runAgent({ targetDir: process.cwd() });
  assert.equal(res.status, 'completed');
});

import { analyzeArchitecture } from '../src/agent.mjs';

test('cycle paths are explicit and deduplicated', () => {
  const graph = new Map([['a.js', ['b.js']], ['b.js', ['a.js']], ['c.js', ['a.js']]]);
  const cycles = detectCycles(graph);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ['a.js', 'b.js', 'a.js']);
});

test('god-file detection and fan-in/fan-out', () => {
  const deps = Array.from({ length: 8 }, (_, i) => `m${i}.js`);
  const files = [
    { file: 'god.js', loc: 900, imports: deps },
    ...deps.map((f) => ({ file: f, loc: 40, imports: ['hub.js'] })),
    { file: 'hub.js', loc: 30, imports: [] },
  ];
  const arch = analyzeArchitecture(files, { hubFanIn: 5 });
  assert.equal(arch.godFiles.length, 1);
  assert.equal(arch.godFiles[0].file, 'god.js');
  assert.equal(arch.godFiles[0].fanOut, 8);
  assert.ok(arch.godFiles[0].reasons.some((r) => r.includes('900 lines')));
  const hub = arch.modules.find((m) => m.file === 'hub.js');
  assert.equal(hub.fanIn, 8);
  assert.equal(arch.hubs[0].file, 'hub.js');
  assert.deepEqual(arch.cyclePaths, []);
});
