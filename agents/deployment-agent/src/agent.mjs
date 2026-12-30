import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixDockerfile, verifyFix } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

// Dockerfile audit. Original hard checks (FROM/EXPOSE/HEALTHCHECK) keep their
// meaning; non-root user, base pinning, layer-cache order and port sanity are
// warnings + structured details, while literal secrets in ENV and an explicit
// root final user are hard issues. Secret *values* are never echoed back.

const SECRET_ENV_RE = /(SECRET|TOKEN|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|CREDENTIAL)/i;

function parseInstructions(content) {
  // Join backslash continuations, drop comments/blank lines.
  const joined = String(content || '').replace(/\\\r?\n\s*/g, ' ');
  return joined.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const m = line.match(/^([A-Za-z]+)\s+(.*)$/);
      return m ? { instruction: m[1].toUpperCase(), args: m[2].trim(), raw: line } : { instruction: line.toUpperCase(), args: '', raw: line };
    });
}

export function auditDockerfile(content) {
  const text = String(content || '');
  const issues = [];
  const warnings = [];
  const instructions = parseInstructions(text);

  if (!/^FROM\s+/m.test(text)) issues.push('Missing FROM base image');
  if (!/EXPOSE\s+\d+/m.test(text)) issues.push('Missing EXPOSE port declaration');
  if (!/HEALTHCHECK/m.test(text)) issues.push('Missing HEALTHCHECK instruction');

  // Stages: USER/HEALTHCHECK only protect the final stage, so track per stage.
  const stages = [];
  let stage = null;
  for (const ins of instructions) {
    if (ins.instruction === 'FROM') {
      const parts = ins.args.split(/\s+/);
      const image = parts.find((p) => !p.startsWith('--')) || '';
      const asIdx = parts.findIndex((p) => p.toUpperCase() === 'AS');
      stage = { baseImage: image, name: asIdx >= 0 ? parts[asIdx + 1] : null, user: null, hasHealthcheck: false };
      stages.push(stage);
    } else if (stage && ins.instruction === 'USER') {
      stage.user = ins.args.split(/[:\s]/)[0];
    } else if (stage && ins.instruction === 'HEALTHCHECK') {
      stage.hasHealthcheck = !/^NONE\b/i.test(ins.args);
    }
  }
  const finalStage = stages[stages.length - 1] || null;

  for (const s of stages) {
    if (!s.baseImage || s.baseImage === 'scratch') continue;
    if (s.baseImage.includes('@sha256:')) continue; // digest-pinned: strongest
    const tag = s.baseImage.includes(':') ? s.baseImage.split(':').pop() : null;
    if (!tag || tag === 'latest') warnings.push(`Base image ${s.baseImage} is unpinned (no tag or :latest); pin a version or digest for reproducible builds.`);
    else if (!/\d/.test(tag)) warnings.push(`Base image ${s.baseImage} tag "${tag}" carries no version number; pin an explicit version.`);
  }

  if (finalStage) {
    if (!finalStage.user) warnings.push('Final stage sets no USER; the container runs as root by default. Add a non-root USER.');
    else if (finalStage.user === 'root' || finalStage.user === '0') issues.push('Final stage runs as root (USER root/0); switch to a non-root user.');
    if (stages.length > 1 && !finalStage.hasHealthcheck && stages.some((s) => s.hasHealthcheck)) {
      warnings.push('HEALTHCHECK is only in a build stage; the final stage has none, so orchestrators cannot probe the running container.');
    }
  }

  // ENV/ARG secrets: names only in the report, never values.
  const envKeys = [];
  const secretEnvKeys = [];
  for (const ins of instructions) {
    if (ins.instruction !== 'ENV' && ins.instruction !== 'ARG') continue;
    // Legacy "ENV KEY value" form has no '='; normalise it to KEY=value.
    const args = ins.args.includes('=') ? ins.args : ins.args.replace(/^(\S+)\s+/, '$1=');
    for (const pair of args.matchAll(/([A-Za-z_][A-Za-z0-9_]*)(?:=([^\s]*))?/g)) {
      const [, key, value] = pair;
      envKeys.push(key);
      if (SECRET_ENV_RE.test(key) && value && !/^\$\{?[A-Za-z_]/.test(value)) {
        secretEnvKeys.push(key);
        issues.push(`${ins.instruction} ${key} embeds a literal secret in the image; inject it at runtime instead.`);
      } else if (SECRET_ENV_RE.test(key) && ins.instruction === 'ARG') {
        warnings.push(`ARG ${key} looks like a secret; build args are visible in image history — use a build secret mount.`);
      }
    }
  }

  // Exposed ports.
  const exposedPorts = [];
  for (const ins of instructions) {
    if (ins.instruction !== 'EXPOSE') continue;
    for (const token of ins.args.split(/\s+/)) {
      const port = Number(token.split('/')[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) issues.push(`EXPOSE ${token} is not a valid port (1-65535).`);
      else {
        exposedPorts.push(port);
        if (port < 1024) warnings.push(`EXPOSE ${port} is a privileged port; a non-root user cannot bind it — prefer a high port behind a proxy.`);
      }
    }
  }

  // Layer-cache order: copying the whole context before installing deps busts
  // the dependency layer on every source change.
  const firstBroadCopy = instructions.findIndex((i) => (i.instruction === 'COPY' || i.instruction === 'ADD') && /^(\.\/?|\*)\s/.test(i.args));
  const installIdx = instructions.findIndex((i) => i.instruction === 'RUN' && /\b(npm (ci|install)|yarn( install)?|pnpm install|pip install|bundle install|go mod download)\b/.test(i.args));
  const manifestCopyIdx = instructions.findIndex((i) => i.instruction === 'COPY' && /(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements\.txt|Gemfile|go\.mod)/.test(i.args));
  const layerCache = {
    broadCopyBeforeInstall: firstBroadCopy !== -1 && installIdx !== -1 && firstBroadCopy < installIdx,
    manifestCopiedBeforeInstall: manifestCopyIdx !== -1 && installIdx !== -1 && manifestCopyIdx < installIdx,
  };
  if (layerCache.broadCopyBeforeInstall) warnings.push('COPY of the whole context comes before dependency install; every source change busts the dependency layer. Copy manifests, install, then copy source.');
  if (instructions.some((i) => i.instruction === 'RUN' && /\bnpm install\b/.test(i.args))) warnings.push('npm install in a Dockerfile is not reproducible; use npm ci with a committed lockfile.');
  if (instructions.some((i) => i.instruction === 'ADD' && /^https?:\/\//.test(i.args))) warnings.push('ADD from a URL skips checksum verification; download with a pinned checksum or COPY a vendored file.');

  if (instructions.some((i) => (i.instruction === 'COPY' || i.instruction === 'ADD') && /(^|\s)\.env(\s|$|\.)/.test(i.args))) issues.push('Dockerfile copies a .env file into the image; secrets baked into layers are extractable — inject at runtime.');
  if (instructions.some((i) => i.instruction === 'RUN' && /chmod\s+(?:-R\s+)?777\b/.test(i.args))) warnings.push('chmod 777 makes files world-writable in the image; grant the minimum mode/ownership instead.');

  if (instructions.some((i) => (i.instruction === 'CMD' || i.instruction === 'ENTRYPOINT') && !i.args.trim().startsWith('['))) warnings.push('Shell-form CMD/ENTRYPOINT runs via /bin/sh, so signals (SIGTERM) may not reach the app; use exec form ["node", "x.js"].');

  if (instructions.some((i) => i.instruction === 'RUN' && /apt-get\s+install/.test(i.args) && !/rm\s+-rf\s+\/var\/lib\/apt\/lists/.test(i.args))) warnings.push('apt-get install without removing /var/lib/apt/lists bloats the image layer; clean the lists in the same RUN.');

  if (instructions.some((i) => i.instruction === 'ENV' && /NODE_ENV[= ]development/.test(i.args))) warnings.push('NODE_ENV=development baked into the image disables production optimisations and may enable debug output; set production.');

  if (instructions.some((i) => i.instruction === 'COPY' && /^\.\/?\s+\.\/?$/.test(i.args.trim()))) warnings.push('COPY . . copies the whole build context (including .git/secrets if not dockerignored); copy only what the image needs.');

  if (instructions.some((i) => i.instruction === 'RUN' && /apt-get\s+install/.test(i.args) && !/--no-install-recommends/.test(i.args))) warnings.push('apt-get install without --no-install-recommends pulls optional packages into the image; add the flag.');

  return {
    ready: issues.length === 0,
    issues,
    warnings,
    details: {
      stages,
      finalUser: finalStage ? finalStage.user : null,
      runsAsNonRoot: Boolean(finalStage?.user && finalStage.user !== 'root' && finalStage.user !== '0'),
      hasHealthcheck: Boolean(finalStage?.hasHealthcheck),
      exposedPorts,
      envKeys: [...new Set(envKeys)],
      secretEnvKeys: [...new Set(secretEnvKeys)],
      layerCache,
    },
  };
}

export async function runAgent(input = {}) {
  if (input.dockerfile) {
    const audit = auditDockerfile(input.dockerfile);
    const result = { status: 'completed', audit };
    if (input.fix) {
      const fix = autofixDockerfile(input.dockerfile);
      const reaudit = auditDockerfile(fix.fixedSource);
      const ruleFindings = (a) => [...a.issues, ...a.warnings].map((message) => ({
        rule: /npm install/i.test(message) ? 'npm-install-not-ci'
          : /no USER|runs as root/i.test(message) ? 'no-nonroot-user' : 'other',
      }));
      result.fix = { ...fix, verification: verifyFix(ruleFindings(audit), ruleFindings(reaudit), fix.applied) };
    }
    return result;
  }
  if (input.healthUrl) {
    const t0 = Date.now();
    const res = await fetch(input.healthUrl);
    return { status: res.ok ? 'completed' : 'failed', httpStatus: res.status, latencyMs: Date.now() - t0 };
  }
  return { status: 'completed', message: 'Provide dockerfile or healthUrl to verify.' };
}
