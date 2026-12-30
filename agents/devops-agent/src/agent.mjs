import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixCiWorkflow, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// Line-oriented GitHub Actions audit (no YAML dependency in this repo).
// Hard issues keep the original contract; permissions/concurrency/timeout and
// pinning strength are reported as warnings + structured details so a workflow
// that was "valid" before does not silently become invalid — except genuinely
// dangerous settings (write-all permissions, branch/unpinned actions).

function pinningLevel(ref) {
  if (!ref) return 'unpinned';
  if (/^[0-9a-f]{40}$/i.test(ref)) return 'sha';
  if (/^v?\d+(\.\d+){0,2}$/.test(ref)) return 'version';
  return 'branch';
}

/**
 * Script files a workflow invokes directly (node/bash/sh/python <path>,
 * ./<path>.sh). Build outputs under dist/ are generated in-workflow and
 * excluded — flagging them would be a false positive.
 */
export function workflowScriptRefs(yamlInput) {
  const yaml = String(yamlInput || '');
  const refs = new Set();
  for (const m of yaml.matchAll(/\b(?:node|bash|sh|python3?)\s+(\.?\/)?([\w./-]+\.(?:mjs|cjs|js|sh|py|ts))\b/g)) {
    refs.add(m[2].replace(/^\.\//, ''));
  }
  for (const m of yaml.matchAll(/(?:^|\s)\.\/([\w./-]+\.sh)\b/gm)) {
    refs.add(m[1]);
  }
  return [...refs].filter((r) => !r.includes('/dist/') && !r.startsWith('dist/'));
}

export function auditCiWorkflow(yamlInput, knownFiles = null) {
  const yaml = String(yamlInput || '');
  const issues = [];
  const warnings = [];

  if (!/^on:\s*/m.test(yaml) && !/^["']on["']:\s*/m.test(yaml)) issues.push('Missing workflow trigger block');
  if (!/actions\/checkout@(v4|[0-9a-f]{40})\b/.test(yaml)) issues.push('Prefer pinned actions/checkout@v4');
  if (/cron:\s*['"]30\s+0\s+\*\s+\*\s+\*['"]/.test(yaml) === false && /daily/i.test(yaml)) {
    issues.push('Daily 06:00 AM IST workflow should schedule cron "30 0 * * *" UTC.');
  }

  // Triggers + crons (cron duplication within one workflow).
  const crons = [...yaml.matchAll(/cron:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((m) => m[1].trim());
  const duplicateCrons = [...new Set(crons.filter((c, i) => crons.indexOf(c) !== i))];
  for (const cron of duplicateCrons) warnings.push(`Cron "${cron}" is scheduled more than once in this workflow; duplicate runs will race.`);

  // Permissions: top-level or per-job.
  const permissionLines = [...yaml.matchAll(/^(\s*)permissions:\s*(.*)$/gm)];
  const writeAll = /permissions:\s*write-all\b/.test(yaml);
  const hasPermissions = permissionLines.length > 0;
  if (writeAll) issues.push('permissions: write-all grants the token write access to everything; scope it to the minimum (e.g. contents: read).');
  if (!hasPermissions) warnings.push('No permissions block; the GITHUB_TOKEN gets the repository default, which may be write. Add least-privilege permissions.');
  const writeScopes = [...yaml.matchAll(/^\s+([a-z-]+):\s*write\s*$/gm)].map((m) => m[1]);

  // Concurrency guard against overlapping runs of the same workflow.
  const hasConcurrency = /^\s*concurrency:/m.test(yaml);
  if (!hasConcurrency) warnings.push('No concurrency block; overlapping runs (push + schedule) can race. Add a concurrency group, with cancel-in-progress where safe.');

  // Job timeouts: a hung job otherwise burns the 6h default.
  const timeouts = [...yaml.matchAll(/timeout-minutes:\s*(\d+)/g)].map((m) => Number(m[1]));
  if (!timeouts.length) warnings.push('No timeout-minutes set; a hung job runs until the platform default (6h). Set a per-job timeout.');
  for (const t of timeouts) if (t > 120) warnings.push(`timeout-minutes: ${t} is very long; confirm the job really needs over 2h.`);

  // Action pinning.
  const actions = [...yaml.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => {
    const raw = m[1].replace(/['"]/g, '');
    const at = raw.lastIndexOf('@');
    const name = at === -1 ? raw : raw.slice(0, at);
    const ref = at === -1 ? null : raw.slice(at + 1);
    return { action: name, ref, pinning: name.startsWith('./') || name.startsWith('docker://') ? 'local' : pinningLevel(ref) };
  });
  for (const a of actions) {
    if (a.pinning === 'unpinned') issues.push(`Action ${a.action} has no @ref; pin it to a version or commit SHA.`);
    else if (a.pinning === 'branch') issues.push(`Action ${a.action}@${a.ref} tracks a branch; pin it to a version tag or commit SHA so runs are reproducible.`);
    else if (a.pinning === 'version') warnings.push(`Action ${a.action}@${a.ref} is version-pinned; a full commit SHA pin is stronger against tag re-pointing.`);
  }

  if (/pull_request_target/.test(yaml) && /actions\/checkout/.test(yaml) && /ref:\s*\$\{\{\s*github\.event\.pull_request\.head/.test(yaml)) {
    issues.push('pull_request_target checks out the PR head ref; untrusted code would run with a privileged token.');
  }

  if (/echo[^\n]*\$\{\{\s*secrets\./.test(yaml)) issues.push('Workflow echoes a secret value into logs; secrets must never be printed (masking is not a guarantee).');
  if (/(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:sh|bash)\b/.test(yaml)) issues.push('Workflow pipes a downloaded script into a shell; pin and checksum-verify it, or vendor the script.');
  if (/permissions:\s*write-all/.test(yaml) && /pull_request/.test(yaml)) issues.push('write-all token on a pull_request workflow; fork PR code must run with a read-only token.');

  if (/continue-on-error:\s*true/.test(yaml)) issues.push('continue-on-error: true masks step failures; a broken build reports green. Scope it to the one flaky step or remove it.');
  if (/\b(?:npm ci|yarn install|pnpm install)\b/.test(yaml) && !/actions\/cache/.test(yaml)) warnings.push('Workflow installs dependencies with no actions/cache; every run pays full install time.');
  if (!/^name:/m.test(yaml)) warnings.push('Workflow has no name:; unnamed runs are indistinguishable in the Actions list.');
  if (/https:\/\/[^\s]*\$\{\{\s*secrets\./.test(yaml)) issues.push('Secret token embedded in a URL in the workflow; URLs leak into logs/process lists. Use a credential helper or header.');
  if (/pull_request/.test(yaml) && /runs-on:\s*\[?\s*self-hosted/.test(yaml)) issues.push('Self-hosted runner on a pull_request workflow; fork PR code would execute on your infrastructure.');
  if (/\bdeploy\b/i.test(yaml) && !/^\s*environment:/m.test(yaml)) warnings.push('Deploy job has no environment: protection rules/approvals and deployment history are bypassed.');
  // Missing script file (round 6 context): only judged when the caller
  // supplies the repo's known files — without that evidence, no claim.
  const scriptRefs = workflowScriptRefs(yaml);
  const missingScripts = Array.isArray(knownFiles)
    ? scriptRefs.filter((r) => !knownFiles.includes(r))
    : [];
  for (const ref of missingScripts) {
    issues.push(`Workflow runs missing script file "${ref}" (not in the repository); the step will fail with file-not-found.`);
  }

  return {
    valid: issues.length === 0,
    issues,
    warnings,
    details: {
      crons,
      duplicateCrons,
      hasPermissions,
      writeAll,
      writeScopes: [...new Set(writeScopes)],
      hasConcurrency,
      timeoutMinutes: timeouts,
      actions,
      scriptRefs,
      missingScripts,
    },
  };
}

// Cross-workflow view: the same cron in several workflows is a duplication
// hint (they start together and contend for the same quota/runner pool).
export function auditCiWorkflows(workflows = [], knownFiles = null) {
  const audits = workflows.map((w) => ({
    name: w.name || w.path || '<unnamed>',
    ...auditCiWorkflow(w.yaml ?? w.content ?? '', knownFiles),
  }));
  const cronOwners = new Map();
  for (const audit of audits) {
    for (const cron of new Set(audit.details.crons)) {
      cronOwners.set(cron, [...(cronOwners.get(cron) || []), audit.name]);
    }
  }
  const sharedCrons = [...cronOwners.entries()]
    .filter(([, owners]) => owners.length > 1)
    .map(([cron, owners]) => ({ cron, workflows: owners }));
  const hints = sharedCrons.map(({ cron, workflows: owners }) =>
    `Cron "${cron}" is shared by ${owners.join(', ')}; stagger schedules if they share quota or write to the same place.`);
  return { valid: audits.every((a) => a.valid), audits, sharedCrons, hints };
}

export async function runAgent(input = {}) {
  if (Array.isArray(input.workflows) && input.workflows.length) {
    const result = { status: 'completed', ...auditCiWorkflows(input.workflows, input.knownFiles ?? null) };
    if (input.fix) {
      const warnFindings = (a) => [...a.issues, ...a.warnings].map((message) => ({
        rule: /permissions/i.test(message) ? 'missing-permissions'
          : /concurrency/i.test(message) ? 'missing-concurrency'
          : /timeout/i.test(message) ? 'missing-timeout'
          : /more than once/i.test(message) ? 'duplicate-cron' : 'other',
      }));
      result.fix = aggregateFixes(input.workflows.map((w) => {
        const yaml = w.yaml ?? w.content ?? '';
        const fix = autofixCiWorkflow(yaml);
        return { file: w.name || w.path || 'workflow.yml', fix, verification: verifyFix(warnFindings(auditCiWorkflow(yaml)), warnFindings(auditCiWorkflow(fix.fixedSource)), fix.applied) };
      }));
    }
    return result;
  }
  const audit = auditCiWorkflow(input.yaml || '', input.knownFiles ?? null);
  const result = { status: 'completed', audit };
  if (input.fix && input.yaml) {
    const fix = autofixCiWorkflow(input.yaml);
    const reaudit = auditCiWorkflow(fix.fixedSource);
    const warnFindings = (a) => [...a.issues, ...a.warnings].map((message) => ({
      rule: /permissions/i.test(message) ? 'missing-permissions'
        : /concurrency/i.test(message) ? 'missing-concurrency'
        : /timeout/i.test(message) ? 'missing-timeout'
        : /more than once/i.test(message) ? 'duplicate-cron' : 'other',
    }));
    result.fix = { ...fix, verification: verifyFix(warnFindings(audit), warnFindings(reaudit), fix.applied) };
  }
  return result;
}
