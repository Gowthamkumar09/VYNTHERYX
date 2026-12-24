import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseGeneratedRepos,
  upsertGeneratedRepoRow,
} from '../src/engine/generated-repos-readme.js';

const entry = {
  slug: 'darc-edge-video-accelerator',
  repoUrl: 'https://github.com/Gowthamkumar09/darc-edge-video-accelerator',
  description: 'DARC controller | edge video',
  createdDate: '2026-12-20',
};

describe('generated repos README table', () => {
  it('appends the section when markers are missing', () => {
    const out = upsertGeneratedRepoRow('# VYNTHERYX\n', entry);
    assert.match(out, /## Repositories Created by VYNTHERYX/);
    assert.equal(parseGeneratedRepos(out).length, 1);
    assert.equal(parseGeneratedRepos(out)[0].description, 'DARC controller | edge video');
  });

  it('updates in place without duplicating and keeps created date', () => {
    const once = upsertGeneratedRepoRow('# VYNTHERYX\n', entry);
    const twice = upsertGeneratedRepoRow(once, {
      ...entry,
      description: 'Updated description',
      createdDate: '2026-12-21',
    });
    const rows = parseGeneratedRepos(twice);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].description, 'Updated description');
    assert.equal(rows[0].createdDate, '2026-12-20');
  });

  it('sorts by created date and preserves surrounding README', () => {
    const base = upsertGeneratedRepoRow('# V\n\ntail\n', entry);
    const out = upsertGeneratedRepoRow(base, {
      slug: 'aaa-first',
      repoUrl: 'https://github.com/Gowthamkumar09/aaa-first',
      description: 'earlier',
      createdDate: '2026-12-19',
    });
    const rows = parseGeneratedRepos(out);
    assert.deepEqual(rows.map((r) => r.slug), ['aaa-first', entry.slug]);
    assert.match(out, /^# V/);
  });

  it('labels archived old versions and never duplicates the label', () => {
    const archived = {
      slug: 'solo-self-supervised-on-policy-rl',
      repoUrl: 'https://github.com/Gowthamkumar09/solo-self-supervised-on-policy-rl',
      description: 'SOLO toolkit',
      createdDate: '2026-12-21',
    };
    const once = upsertGeneratedRepoRow('# VYNTHERYX\n', archived);
    assert.match(
      once,
      /⚠️ \*\*Archived old version\*\* → \[solo-sdk\]\(https:\/\/github\.com\/Gowthamkumar09\/solo-sdk\)/,
    );
    // Parse strips the label, so regeneration cannot stack it twice.
    assert.equal(parseGeneratedRepos(once)[0].description, 'SOLO toolkit');
    const twice = upsertGeneratedRepoRow(once, archived);
    assert.equal(twice.match(/Archived old version/g)?.length, 1);
  });

  it('rejects invalid slug and non-GitHub URL', () => {
    assert.throws(() => upsertGeneratedRepoRow('# V\n', { ...entry, slug: 'Bad Slug' }));
    assert.throws(() =>
      upsertGeneratedRepoRow('# V\n', { ...entry, repoUrl: 'https://evil.example/x' }),
    );
  });
});
