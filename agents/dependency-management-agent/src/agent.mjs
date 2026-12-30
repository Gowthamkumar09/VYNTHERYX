import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixPackageDependencies, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

/** How tightly a version specifier pins a dependency. */
export function classifyPinning(ver) {
  const v = String(ver || '').trim();
  if (v === '' || v === '*' || v === 'latest' || v === 'x' || /^\d+\.x$/i.test(v)) return 'unpinned';
  if (/^(file|link|workspace|portal):/.test(v)) return 'local';
  if (/^(git|github|https?):/.test(v) || v.includes('://')) return 'url';
  if (/^\d+\.\d+\.\d+(?:[-+].*)?$/.test(v)) return 'exact';
  if (/^\^/.test(v)) return 'caret';
  if (/^~/.test(v)) return 'tilde';
  if (/^(>=|>|<|<=)/.test(v) || v.includes('||') || v.includes(' - ')) return 'open-range';
  return 'range';
}

/**
 * `warnings` keeps its original meaning (unpinned + duplicates) so `clean`
 * is unchanged. Pinning quality, license and outdated-range risk are
 * reported separately as `advisories` — range risk is judged from the
 * specifier alone (no registry lookup, so no invented "latest" versions).
 */
export function auditPackageDependencies(pkg = {}) {
  const warnings = [];
  const advisories = [];
  const pinning = { exact: 0, caret: 0, tilde: 0, range: 0, 'open-range': 0, unpinned: 0, url: 0, local: 0 };
  const all = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const [name, ver] of Object.entries(all)) {
    const v = String(ver || '').trim();
    const kind = classifyPinning(v);
    pinning[kind] += 1;
    if (v === '*' || v === 'latest' || v === '') {
      warnings.push(`Unpinned version specifier "${v}" for dependency "${name}".`);
    }
    if (pkg.dependencies?.[name] && pkg.devDependencies?.[name]) {
      warnings.push(`Duplicate dependency "${name}" in both dependencies and devDependencies.`);
    }
    if (kind === 'local' && pkg.dependencies?.[name]) {
      warnings.push(`Local file dependency "${name}" ("${v}") in production dependencies; it will not exist for consumers/CI — publish it or move it to devDependencies.`);
    }
    if (kind === 'open-range') {
      advisories.push(`Outdated-range risk: "${name}" uses open range "${v}", which can silently pull a new major version.`);
    } else if (kind === 'caret' && /^\^0\./.test(v)) {
      advisories.push(`Outdated-range risk: "${name}" is pre-1.0 ("${v}"); caret ranges on 0.x allow breaking minor bumps.`);
    } else if (kind === 'url' && !/#[0-9a-f]{7,40}$/i.test(v)) {
      advisories.push(`Pinning risk: "${name}" is fetched from a URL/git ref without a pinned commit ("${v}").`);
    }
  }
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
    const cmd = pkg.scripts?.[hook];
    if (typeof cmd === 'string' && /(curl|wget|Invoke-WebRequest|powershell|\bsh\b|\bbash\b|node\s+-e)/.test(cmd)) {
      advisories.push(`Lifecycle script risk: "${hook}" runs shell/network code on every install ("${cmd.slice(0, 80)}"); consumers execute it automatically.`);
    }
  }
  if (!pkg.engines) advisories.push('Missing "engines" field in package.json; the supported Node range is unstated for consumers/CI.');
  for (const [name, ver] of Object.entries(pkg.peerDependencies || {})) { if (String(ver).trim() === '*' || String(ver).trim() === 'latest') advisories.push(`Unpinned peer dependency "${name}" ("${ver}"); consumers can install an incompatible major.`); }
  const license = typeof pkg.license === 'string' && pkg.license.trim() ? pkg.license.trim() : null;
  if (!license) {
    advisories.push('Missing "license" field in package.json; consumers cannot tell how this package may be used.');
  }
  const total = Object.keys(all).length;
  return {
    clean: warnings.length === 0,
    totalDependencies: total,
    warnings,
    advisories,
    license,
    pinning,
    pinningQuality: total
      ? Number(((pinning.exact + pinning.tilde) / total).toFixed(3))
      : null,
  };
}

/**
 * Do two semver specifiers share at least one version? (round 6 context)
 * Exact/caret/tilde ranges are compared as [low, high) intervals; caret
 * on 0.x caps at the next minor. Unparseable/open specifiers return null
 * (unknown — never claimed as a conflict).
 */
export function versionRangesOverlap(a, b) {
  const interval = (spec) => {
    const m = String(spec || '').trim().match(/^([\^~]?)(\d+)\.(\d+)\.(\d+)/);
    if (!m) return null;
    const prefix = m[1];
    const [major, minor, patch] = [Number(m[2]), Number(m[3]), Number(m[4])];
    const low = [major, minor, patch];
    let high;
    if (prefix === '^') high = major > 0 ? [major + 1, 0, 0] : [0, minor + 1, 0];
    else if (prefix === '~') high = [major, minor + 1, 0];
    else high = [major, minor, patch + 1];
    return { low, high };
  };
  const cmp = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  const ia = interval(a); const ib = interval(b);
  if (!ia || !ib) return null;
  return cmp(ia.low, ib.high) < 0 && cmp(ib.low, ia.high) < 0;
}

export function auditWorkspaceDependencies(pkgs = []) {
  const warnings = [];
  const advisories = [];
  const pinning = { exact: 0, caret: 0, tilde: 0, range: 0, 'open-range': 0, unpinned: 0, url: 0, local: 0 };
  let totalDependencies = 0;
  const versions = new Map();
  const declaredIn = new Map();
  const specsByDep = new Map(); // dep -> [{ spec, where }]
  for (const entry of pkgs) {
    const name = entry.name || entry.pkg?.name || 'package.json';
    const audit = auditPackageDependencies(entry.pkg || {});
    totalDependencies += audit.totalDependencies;
    for (const w of audit.warnings) warnings.push(`[${name}] ${w}`);
    for (const a of audit.advisories) advisories.push(`[${name}] ${a}`);
    for (const k of Object.keys(pinning)) pinning[k] += audit.pinning[k] || 0;
    const all = {
      ...(entry.pkg?.dependencies || {}), ...(entry.pkg?.devDependencies || {}),
      ...(entry.pkg?.peerDependencies || {}),
    };
    for (const [dep, ver] of Object.entries(all)) {
      if (!declaredIn.has(dep)) declaredIn.set(dep, []);
      declaredIn.get(dep).push(name);
      if (!specsByDep.has(dep)) specsByDep.set(dep, []);
      specsByDep.get(dep).push({ spec: String(ver), where: name });
      if (versions.has(dep) && versions.get(dep) !== String(ver)) {
        warnings.push(`Version mismatch for \"${dep}\": ${versions.get(dep)} vs ${ver} in ${name}.`);
      } else versions.set(dep, String(ver));
    }
  }
  // Disjoint ranges across workspaces (round 6): ^17 vs ^18 can never
  // resolve to one copy; ^18.2 vs ^18.3 overlaps and is compatible.
  const versionConflicts = [];
  for (const [dep, specs] of specsByDep) {
    for (let i = 0; i < specs.length; i += 1) {
      for (let j = i + 1; j < specs.length; j += 1) {
        if (versionRangesOverlap(specs[i].spec, specs[j].spec) === false) {
          versionConflicts.push({ dependency: dep, specs: [specs[i], specs[j]] });
          warnings.push(`Version conflict for "${dep}": ${specs[i].spec} (${specs[i].where}) and ${specs[j].spec} (${specs[j].where}) share no version; installs will duplicate or fail peer resolution.`);
        }
      }
    }
  }
  const duplicateDependencies = [...declaredIn.entries()]
    .filter(([, where]) => where.length > 1)
    .map(([dep, where]) => ({ dependency: dep, declaredIn: where, version: versions.get(dep) }));
  return {
    clean: warnings.length === 0,
    packagesScanned: pkgs.length,
    totalDependencies,
    warnings,
    advisories,
    pinning,
    duplicateDependencies,
    versionConflicts,
  };
}

export async function runAgent(input = {}) {
  if (Array.isArray(input.pkgs) && input.pkgs.length) {
    const result = { status: 'completed', audit: auditWorkspaceDependencies(input.pkgs) };
    if (input.fix) {
      result.fix = aggregateFixes(input.pkgs.map((entry) => {
        const pkg = entry.pkg || entry;
        const fix = autofixPackageDependencies(pkg);
        const before = auditPackageDependencies(pkg).warnings.map((m) => ({ rule: /Duplicate dependency/i.test(m) ? 'duplicate-dependency' : 'other' }));
        const after = auditPackageDependencies(fix.fixedPkg).warnings.map((m) => ({ rule: /Duplicate dependency/i.test(m) ? 'duplicate-dependency' : 'other' }));
        return { file: entry.name || pkg.name || 'package.json', fix, verification: verifyFix(before, after, fix.applied) };
      }));
    }
    return result;
  }
  const audit = auditPackageDependencies(input.pkg || {});
  const result = { status: 'completed', audit };
  if (input.fix) {
    const fix = autofixPackageDependencies(input.pkg || {});
    const reaudit = auditPackageDependencies(fix.fixedPkg);
    const ruleFindings = (a) => a.warnings.map((message) => ({
      rule: /Duplicate dependency/i.test(message) ? 'duplicate-dependency' : 'other',
    }));
    result.fix = { ...fix, verification: verifyFix(ruleFindings(audit), ruleFindings(reaudit), fix.applied) };
  }
  return result;
}
