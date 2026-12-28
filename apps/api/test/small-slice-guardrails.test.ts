import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkPatchGuardrails,
  SMALL_SLICE_LIMITS,
  SMALL_SLICE_PROMPT_CONTRACT,
} from '../src/engine/patch-guardrails.js';

// Regression for 2026-12-28: the bot proposed gutting App.tsx
// (534 -> 18 lines, mission #50) and deleting 100% of advanced.ts
// (#51). The old guard only blocked >60% deletion after generation;
// the prompt asked for complete files with no size limit while the
// targets were truncated in the prompt. Small-slice contract +
// tighter guards must reject those shapes and steer to a slice.
const lines = (n: number, prefix = 'line') =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i}`).join('\n');
const ctx = { title: 'Improve website', category: 'feature' };

describe('small-slice guardrails', () => {
  it('prompt contract names the caps the guardrails enforce', () => {
    assert.match(SMALL_SLICE_PROMPT_CONTRACT, /SMALL-SLICE CONTRACT/);
    assert.match(
      SMALL_SLICE_PROMPT_CONTRACT,
      new RegExp(`${SMALL_SLICE_LIMITS.maxFiles} files`),
    );
    assert.match(SMALL_SLICE_PROMPT_CONTRACT, /85%/);
    assert.match(SMALL_SLICE_PROMPT_CONTRACT, /smaller slice|smallest verified slice/);
  });

  it('blocks the overnight App.tsx gutting shape', () => {
    const prev = lines(534);
    const res = checkPatchGuardrails(
      [{ relativePath: 'apps/web/src/App.tsx', content: lines(18, 'new') }],
      { ...ctx, previousFiles: { 'apps/web/src/App.tsx': prev } },
    );
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.rule === 'destructive-diff'));
  });

  it('blocks deleting 40% of a file (old guard allowed up to 60%)', () => {
    const prev = lines(200);
    const res = checkPatchGuardrails(
      [{ relativePath: 'apps/api/src/engine/x.ts', content: lines(120) }],
      { ...ctx, previousFiles: { 'apps/api/src/engine/x.ts': prev } },
    );
    assert.ok(res.violations.some((v) => v.rule === 'destructive-diff'));
  });

  it('blocks wholesale rewrite of a large file even at same length', () => {
    const prev = lines(1059);
    const res = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/src/engine/advanced.ts',
          content: lines(1059, 'rewritten'),
        },
      ],
      {
        ...ctx,
        previousFiles: { 'apps/api/src/engine/advanced.ts': prev },
      },
    );
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.rule === 'large-file-rewrite'));
  });

  it('allows a small slice in a large file preserving >=85% verbatim', () => {
    const prev = lines(534);
    const next = prev.replace('line 10', 'line 10 // luxury tweak');
    const res = checkPatchGuardrails(
      [{ relativePath: 'apps/web/src/App.tsx', content: next }],
      { ...ctx, previousFiles: { 'apps/web/src/App.tsx': prev } },
    );
    assert.equal(
      res.violations.some((v) =>
        ['destructive-diff', 'large-file-rewrite', 'oversized-patch'].includes(
          v.rule,
        ),
      ),
      false,
      JSON.stringify(res.violations),
    );
  });

  it('allows one small new module plus executed test', () => {
    const res = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/src/engine/mission-copy.ts',
          content: "export const missionCopy = 'luxury';\n",
        },
        {
          relativePath: 'apps/api/test/mission-copy.test.ts',
          content:
            "import assert from 'node:assert/strict';\n" +
            "import { missionCopy } from '../src/engine/mission-copy.js';\n" +
            "assert.equal(missionCopy, 'luxury');\n",
        },
      ],
      { title: 'Add mission copy module', category: 'feature', previousFiles: {} },
    );
    assert.equal(res.ok, true, JSON.stringify(res.violations));
  });

  it('blocks patches over the file cap', () => {
    const files = Array.from(
      { length: SMALL_SLICE_LIMITS.maxFiles + 1 },
      (_, i) => ({
        relativePath: `apps/api/src/engine/mod-${i}.ts`,
        content: `export const v${i} = ${i};\n`,
      }),
    );
    const res = checkPatchGuardrails(files, { ...ctx, previousFiles: {} });
    assert.ok(res.violations.some((v) => v.rule === 'oversized-patch'));
  });

  it('blocks patches over the changed-lines cap', () => {
    const res = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/src/engine/huge.ts',
          content: lines(SMALL_SLICE_LIMITS.maxDiffLines + 50, 'export const x'),
        },
      ],
      { ...ctx, previousFiles: {} },
    );
    assert.ok(res.violations.some((v) => v.rule === 'oversized-patch'));
  });
});
