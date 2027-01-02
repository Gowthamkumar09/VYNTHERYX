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

test('SSRF alignment: IPv6, DNS-private, redirect-to-loopback, body cap', async () => {
  assert.equal(isPrivateHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateHost('fe80::1'), true);
  assert.equal(isPrivateHost('fd00::1'), true);
  const publicResolve = async () => [{ address: '93.184.216.34' }];
  // Public name resolving to a private address is refused before fetch.
  await assert.rejects(
    () => runAgent({ url: 'https://evil.example/' }, {
      resolve: async () => [{ address: '169.254.169.254' }],
      fetchFn: async () => { throw new Error('must not fetch'); },
    }),
    /private or reserved/,
  );
  // Redirect bounce to loopback is refused; target never fetched.
  let fetches = 0;
  await assert.rejects(
    () => runAgent({ url: 'https://ok.example/' }, {
      resolve: publicResolve,
      fetchFn: async () => {
        fetches++;
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:4310/health' } });
      },
    }),
    /Blocked private/,
  );
  assert.equal(fetches, 1);
  // Oversized body is capped while streaming and flagged truncated.
  const big = new Response('word '.repeat(400_000), { status: 200 });
  const res = await runAgent({ url: 'https://ok.example/big' }, {
    resolve: publicResolve,
    fetchFn: async () => big,
  });
  assert.equal(res.truncated, true);
  assert.ok(res.excerpt.length <= 1200);
});

import { isPrivateAddress, assertPublicHttpUrl, fetchPublicText, fetchPublicUrl } from '../src/agent.mjs';

test('SSRF: IPv6/mapped (dotted + hex)/private-first-answer/redirect-to-private blocked', async () => {
  assert.equal(isPrivateAddress('::ffff:127.0.0.1'), true);
  // VY-001: hexadecimal IPv4-mapped spellings encode the same addresses.
  assert.equal(isPrivateAddress('::ffff:7f00:1'), true);
  assert.equal(isPrivateAddress('::ffff:a00:1'), true);
  assert.equal(isPrivateAddress('0:0:0:0:0:FFFF:7F00:0001'), true);
  assert.equal(isPrivateHost('::ffff:7f00:1'), true);
  assert.equal(isPrivateAddress('::ffff:808:808'), false);
  assert.equal(isPrivateAddress('fe80::1'), true);
  assert.equal(isPrivateAddress('fd00::1'), true);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
  await assert.rejects(
    () => runAgent({ url: 'http://[::ffff:7f00:1]/health' }),
    /Blocked private/,
  );
  await assert.rejects(
    () => assertPublicHttpUrl('https://private.example/', { lookup: async () => [{ address: '10.0.0.5', family: 4 }] }),
    /private or reserved/,
  );
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const fetchImpl = async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
  await assert.rejects(() => fetchPublicText('https://example.com/', { lookup, fetchImpl }), /Blocked private/);
});

test('VY-005: true DNS rebinding — public first, private second, only pinned public dialled', async () => {
  // The resolver answers public on validation and private on any second
  // resolution. The production path must never ask twice: it dials only
  // the validated (pinned) address via the requestFn seam, which stands
  // in for the pinned transport and receives exactly those addresses.
  let resolveCalls = 0;
  const dialled = [];
  const resolve = async () => {
    resolveCalls++;
    return resolveCalls === 1
      ? [{ address: '93.184.216.34' }]
      : [{ address: '127.0.0.1' }];
  };
  const requestFn = async (url, init, addresses) => {
    dialled.push(addresses);
    return new Response('public evidence text for research', { status: 200 });
  };
  const res = await runAgent(
    { url: 'https://rebind.example/article' },
    { resolve, requestFn },
  );
  assert.equal(res.status, 'completed');
  assert.equal(res.httpStatus, 200);
  assert.equal(resolveCalls, 1, 'production fetch path performs no second lookup');
  assert.deepEqual(dialled, [[{ address: '93.184.216.34', family: 4 }]]);

  // Same proof directly on fetchPublicUrl with a redirect hop: each hop
  // is resolved/validated/pinned afresh, still one lookup per hop.
  resolveCalls = 0;
  dialled.length = 0;
  const { res: finalRes } = await fetchPublicUrl('https://rebind.example/a', {}, {
    resolve: async (host) => {
      resolveCalls++;
      if (host === 'rebind.example') return [{ address: '93.184.216.34' }];
      return resolveCalls === 2
        ? [{ address: '93.184.216.35' }]
        : [{ address: '10.0.0.5' }];
    },
    requestFn: async (url, init, addresses) => {
      dialled.push(addresses);
      return url.hostname === 'rebind.example'
        ? new Response(null, { status: 302, headers: { location: 'https://other.example/b' } })
        : new Response('ok', { status: 200 });
    },
  });
  assert.equal(finalRes.status, 200);
  assert.equal(resolveCalls, 2, 'exactly one lookup per hop');
  assert.deepEqual(dialled, [
    [{ address: '93.184.216.34', family: 4 }],
    [{ address: '93.184.216.35', family: 4 }],
  ]);
});
