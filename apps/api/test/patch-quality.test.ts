import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bareImportRoot,
  bareImportsIn,
  checkPatchGuardrails,
  collectAllowedBareImports,
  guardrailRepairFeedback,
  PATCH_SHAPE_PROMPT_CONTRACT,
  attemptErrorRepairFeedback,
} from '../src/engine/patch-guardrails.js';
import { repairRetryDecision } from '../src/engine/daily-engineering.js';

// Patch-quality upgrade (prepared 2027-01-01, landed 2027-01-02):
// bot shipped 0/10 two days running. #52 imported express into the
// Fastify API (not installed -> typecheck death), #52/#55/#60 repeated
// guardrail-rejected shapes after generic "smaller slice" feedback,
// and #41/#45 repair denials blamed the task cap when the run budget
// was what actually ran out.
const allowed = collectAllowedBareImports([
  JSON.stringify({
    dependencies: { fastify: '^5.0.0', '@fastify/cors': '^10.0.0', zod: '^4.0.0' },
    devDependencies: { typescript: '^7.0.0' },
  }),
  'not json',
]);

describe('unknown-import guardrail', () => {
  it('collects real dependencies and ignores broken package.json', () => {
    assert.deepEqual(allowed, ['@fastify/cors', 'fastify', 'typescript', 'zod']);
    assert.equal(bareImportRoot('@fastify/cors/x'), '@fastify/cors');
    assert.equal(bareImportRoot('zod/v4'), 'zod');
  });

  it('rejects express in the Fastify API before typecheck (#52 shape)', () => {
    const res = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/src/security/secretLeakCheck.ts',
          content:
            "import express from 'express';\nimport type { FastifyInstance } from 'fastify';\nexport const x = 1;\n",
        },
      ],
      { title: 'Add security check', category: 'security', allowedBareImports: allowed },
    );
    assert.equal(res.ok, false);
    const v = res.violations.find((x) => x.rule === 'unknown-import');
    assert.ok(v);
    assert.match(v.message, /'express' is not a dependency/);
    assert.match(v.message, /Fastify, not Express/);
  });

  it('allows installed, scoped-subpath, node: and relative imports', () => {
    const res = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/src/security/check.ts',
          content:
            "import cors from '@fastify/cors';\nimport { z } from 'zod/v4';\nimport fs from 'node:fs';\nimport { helper } from './helper.js';\nexport const y = [cors, z, fs, helper];\n",
        },
      ],
      { title: 'x', category: 'feature', allowedBareImports: allowed },
    );
    assert.equal(res.ok, true, JSON.stringify(res.violations));
  });

  it('skips the check without allowed list and outside workspaces', () => {
    const patch = [
      { relativePath: 'apps/api/src/a.ts', content: "import express from 'express';\n" },
    ];
    assert.equal(checkPatchGuardrails(patch, { category: 'feature' }).ok, true);
    assert.equal(
      checkPatchGuardrails(
        [{ relativePath: 'applications/demo/src/a.ts', content: "import express from 'express';\n" }],
        { category: 'feature', allowedBareImports: allowed },
      ).ok,
      true,
    );
    assert.deepEqual(bareImportsIn("const s = 'from \"CLI validation\"';\n"), []);
  });
});

describe('guardrail repair feedback', () => {
  it('states the exact shape for tests-only and secret-logging retries', () => {
    const testsOnly = checkPatchGuardrails(
      [
        {
          relativePath: 'apps/api/test/x.test.ts',
          content:
            "import test from 'node:test';\nimport { checkPatchGuardrails } from '../src/engine/patch-guardrails.js';\ntest('x', () => checkPatchGuardrails([]));\n",
        },
      ],
      { title: 'Audit auth', category: 'security', allowedBareImports: allowed },
    );
    const feedback = guardrailRepairFeedback(testsOnly);
    assert.match(feedback, /no-relevant-diff/);
    assert.match(feedback, /MUST change at least one real implementation file/);
    assert.match(feedback, /SMALL-SLICE CONTRACT/);

    const secretLog = checkPatchGuardrails(
      [
        {
          relativePath: 'agents/backend/src/secretScanner.js',
          content: 'console.log(process.env.GROQ_API_KEY);\n',
        },
      ],
      { title: 'Add security check', category: 'security' },
    );
    assert.match(
      guardrailRepairFeedback(secretLog),
      /log only the key name and a boolean/,
    );
  });

  it('tells destructive-diff retries not to re-emit the shortened file', () => {
    const prev = Array.from({ length: 180 }, (_, i) => `line ${i}`).join('\n');
    const res = checkPatchGuardrails(
      [{ relativePath: 'agents/database-engineer/src/agent.mjs', content: 'x\n' }],
      {
        title: 'Fix JavaScript test',
        category: 'feature',
        previousFiles: { 'agents/database-engineer/src/agent.mjs': prev },
      },
    );
    assert.ok(res.violations.some((v) => v.rule === 'destructive-diff'));
    assert.match(guardrailRepairFeedback(res), /Do NOT re-emit the shortened file/);
  });
});

describe('repair retry decision honesty', () => {
  it('blames run budget, not the task cap, for the #45 shape', () => {
    // 2027-01-02 #45: task used 01:33, cap 03:30, run nearly over.
    const d = repairRetryDecision({
      taskElapsedMs: 93_000,
      runElapsedMs: 20 * 60_000 - 60_000,
      budgetMs: 20 * 60_000,
      taskIsMission: false,
    });
    assert.equal(d.retry, false);
    assert.equal(d.reason, 'run-budget');
    assert.match(d.message, /denied \(run budget\)/);
    assert.match(d.message, /within its 03:30 cap/);
  });

  it('blames the task cap only when the task really ate it', () => {
    const d = repairRetryDecision({
      taskElapsedMs: 243_000,
      runElapsedMs: 300_000,
      budgetMs: 12 * 60_000,
      taskIsMission: false,
    });
    assert.equal(d.reason, 'task-cap');
    assert.match(d.message, /denied \(task cap\)/);
    const ok = repairRetryDecision({
      taskElapsedMs: 60_000,
      runElapsedMs: 120_000,
      budgetMs: 12 * 60_000,
      taskIsMission: false,
    });
    assert.deepEqual([ok.retry, ok.reason, ok.message], [true, 'ok', '']);
  });
});

describe('upfront patch shape contract (2027-01-02 shapes)', () => {
  it('names secret-logging, tests-only and JSON shapes before attempt 1', () => {
    assert.match(PATCH_SHAPE_PROMPT_CONTRACT, /real implementation file/);
    assert.match(PATCH_SHAPE_PROMPT_CONTRACT, /Never log.*secret/);
    assert.match(PATCH_SHAPE_PROMPT_CONTRACT, /ONLY the JSON object/);
  });
  it('invalid JSON repair asks for a smaller patch, other errors pass through', () => {
    assert.match(attemptErrorRepairFeedback('Model did not return valid JSON: '), /SMALLER patch/);
    assert.equal(attemptErrorRepairFeedback('typecheck failed'), 'typecheck failed');
  });
  it('guardrails still reject the shapes the contract names', () => {
    const res = checkPatchGuardrails(
      [{ relativePath: 'apps/api/test/only.test.ts', content: "import assert from 'node:assert';\nassert.equal(1,1);\n" }],
      { title: 'Audit auth', category: 'security', allowedBareImports: allowed },
    );
    assert.equal(res.ok, false);
  });
});
