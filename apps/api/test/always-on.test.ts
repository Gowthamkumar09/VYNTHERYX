import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SCOUT_INTERVAL_MS,
  SWEEP_INTERVAL_MS,
  shouldRun,
} from '../src/engine/always-on.js';

test('always-on intervals stay inside free quotas', () => {
  assert.equal(SCOUT_INTERVAL_MS, 30 * 60_000);
  assert.equal(SWEEP_INTERVAL_MS, 6 * 60 * 60_000);
  assert.equal(shouldRun(0, Date.now(), SCOUT_INTERVAL_MS), true);
  assert.equal(shouldRun(Date.now(), Date.now(), SCOUT_INTERVAL_MS), false);
  assert.equal(
    shouldRun(Date.now() - SCOUT_INTERVAL_MS, Date.now(), SCOUT_INTERVAL_MS),
    true,
  );
});

test('Docker runtime copies the sweep source inputs (backend /health regression)', () => {
  // Live sweep was 24/25: backend-agent failed on Render because the
  // runtime image had no apps/api/src, so route parsing found 0 routes
  // and no /health. The runtime stage must copy every source tree the
  // all-25 sweep audits.
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const runtime = dockerfile.slice(dockerfile.indexOf('AS runtime'));
  for (const copy of [
    'COPY --from=build /app/apps/api/src ./apps/api/src',
    'COPY --from=build /app/apps/web/src ./apps/web/src',
    'COPY --from=build /app/.github/workflows ./.github/workflows',
    'COPY --from=build /app/Dockerfile ./Dockerfile',
  ]) {
    assert.ok(runtime.includes(copy), `runtime stage missing: ${copy}`);
  }
});
