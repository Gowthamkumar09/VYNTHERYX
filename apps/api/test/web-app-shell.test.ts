import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Regression guard for 2026-12-27 bot commit da61a3d: a "luxury redesign"
// replaced the whole app shell with a standalone landing page wired to fake
// endpoints (/api/missions), mock fallback data and a hardcoded mission id,
// deleting Mission Control approval, Observability and every page from the
// UI while the heading rendered invisible (gradient-text vs global CSS).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const appSource = fs.readFileSync(path.join(repoRoot, 'apps/web/src/App.tsx'), 'utf8');

describe('web app shell integrity', () => {
  it('keeps the real pages wired in (Mission Control + Observability)', () => {
    assert.match(appSource, /MissionControlPage/);
    assert.match(appSource, /ObservabilityPage/);
    assert.match(appSource, /CommandCenterPage/);
  });

  it('never calls fake mission endpoints or ships mock mission data', () => {
    assert.doesNotMatch(appSource, /fetch\(\s*['"`]\/api\/missions/);
    assert.doesNotMatch(appSource, /Fallback mock data/);
    assert.doesNotMatch(appSource, /e300a3c4-a9bc-4764-ad30-f90f41d43dce/);
  });

  it('never renders a blank Error: from an empty message/statusText', () => {
    assert.doesNotMatch(appSource, /Error: \$\{err\.message \|\| res\.statusText\}/);
  });
});
