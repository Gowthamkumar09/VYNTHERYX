import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTextForSecrets, analyzeQuality, qualityTrend, runAgent } from '../src/agent.mjs';

test('detects hardcoded token patterns accurately', () => {
  assert.deepEqual(scanTextForSecrets('const clean = true;'), []);
  assert.deepEqual(scanTextForSecrets('const k = "' + 'ghp_' + '1234567890abcdefghijklmnop";'), ['github-pat']);
});

const duplicated = 'const sharedResult = computeSharedValue(inputValue, options);';

test('quality metrics: test ratio, TODO density, large files, duplicate lines', () => {
  const { metrics, findings } = analyzeQuality([
    { path: 'src/a.mjs', content: `// TODO: split this\n${duplicated}\nexport const a = 1;\n` },
    { path: 'src/b.mjs', content: `// FIXME: broken edge\n${duplicated}\nexport const b = 2;\n` },
    { path: 'src/large.mjs', content: Array.from({ length: 501 }, (_, i) => `const v${i} = ${i};`).join('\n') },
    { path: 'test/a.test.mjs', content: 'import test from "node:test";\n' },
  ]);
  assert.equal(metrics.sourceFiles, 3);
  assert.equal(metrics.testFiles, 1);
  assert.equal(metrics.testFileRatio, 0.25);
  assert.equal(metrics.todoCount, 1);
  assert.equal(metrics.fixmeCount, 1);
  assert.ok(metrics.todoDensityPer1000Lines > 0);
  assert.equal(metrics.largeFileCount, 1);
  assert.equal(metrics.largeFiles[0].file, 'src/large.mjs');
  assert.equal(metrics.duplicateLineCount, 1);
  assert.equal(metrics.topDuplicates[0].occurrences, 2);
  assert.ok(findings.some((f) => f.includes('exceed 500 lines')));
});

test('trend is null without a previous snapshot and diffs with one', async () => {
  const files = [{ path: 'src/a.mjs', content: 'export const a = 1;\n' }];
  const first = await runAgent({ files });
  assert.equal(first.status, 'completed');
  assert.equal(first.trend, null);
  assert.equal('leaks' in first, false);
  assert.ok(first.findings.some((f) => f.includes('No test files')));

  const trend = qualityTrend(first.quality, { ...first.quality, testFileRatio: 0.5, todoDensityPer1000Lines: 4 });
  assert.equal(trend.deltas.testFileRatio, -0.5);
  assert.equal(trend.directions.testFileRatio, 'worsening');
  assert.equal(qualityTrend(first.quality, null), null);
});
