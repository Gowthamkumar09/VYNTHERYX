import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateHost, extractKeywords, runAgent } from '../src/agent.mjs';

test('blocks loopback/private SSRF hosts and extracts keywords', async () => {
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('169.254.169.254'), true);
  assert.equal(isPrivateHost('example.com'), false);
  await assert.rejects(() => runAgent({ url: 'http://127.0.0.1:4310/health' }), /Blocked private/);
  const res = await runAgent({ topic: 'Architecture', corpus: 'TypeScript Fastify SQLite architecture resilience SQLite' });
  assert.equal(res.keywords[0].word, 'sqlite');
});

import { analyzeCorpus } from '../src/agent.mjs';

test('corpus term frequency, coverage gaps and sourced key sentences', () => {
  const analysis = analyzeCorpus({
    topic: 'sqlite wal checkpoint tuning',
    sources: [
      { source: 'doc-a', text: 'SQLite WAL mode lets readers continue during writes. The wal checkpoint copies pages back into the main database file.' },
      { source: 'doc-b', text: 'A checkpoint that never runs makes the wal file grow without bound over time.' },
    ],
  }, { topTerms: 50 });
  assert.equal(analysis.documents, 2);
  const sqlite = analysis.termFrequency.find((t) => t.term === 'sqlite');
  assert.equal(sqlite.count, 1);
  assert.equal(analysis.termFrequency.find((t) => t.term === 'wal').documentFrequency, 2);
  assert.deepEqual(analysis.coverageGaps, ['tuning']);
  assert.ok(analysis.coveredTerms.includes('checkpoint'));
  assert.ok(analysis.coverageRatio < 1);
  assert.ok(analysis.keySentences.length >= 1);
  assert.ok(['doc-a', 'doc-b'].includes(analysis.keySentences[0].source));
  assert.match(analysis.keySentences[0].sentence, /wal|checkpoint/i);
});

test('runAgent surfaces coverage gaps as uncertainties, no corpus stays honest', async () => {
  const res = await runAgent({ topic: 'redis eviction policy', corpus: 'Redis eviction removes keys when memory is full and clients keep writing data.' });
  assert.ok(res.analysis.coverageGaps.includes('policy'));
  assert.ok(res.uncertainties.some((u) => u.includes('policy')));
  const bare = await runAgent({ topic: 'anything' });
  assert.equal(bare.analysis, null);
});

import { isPrivateAddress, assertPublicHttpUrl, fetchPublicText } from '../src/agent.mjs';

test('SSRF: IPv6/mapped/DNS-rebind/redirect-to-private blocked', async () => {
  assert.equal(isPrivateAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateAddress('fe80::1'), true);
  assert.equal(isPrivateAddress('fd00::1'), true);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
  await assert.rejects(
    () => assertPublicHttpUrl('https://rebind.example/', { lookup: async () => [{ address: '10.0.0.5', family: 4 }] }),
    /private address/,
  );
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const fetchImpl = async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
  await assert.rejects(() => fetchPublicText('https://example.com/', { lookup, fetchImpl }), /Blocked private/);
});
