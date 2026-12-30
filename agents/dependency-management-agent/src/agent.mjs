import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditPackageDependencies(pkg = {}) {
  const warnings = [];
  const all = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const [name, ver] of Object.entries(all)) {
    const v = String(ver || '').trim();
    if (v === '*' || v === 'latest' || v === '') {
      warnings.push(`Unpinned version specifier "${v}" for dependency "${name}".`);
    }
    if (pkg.dependencies?.[name] && pkg.devDependencies?.[name]) {
      warnings.push(`Duplicate dependency "${name}" in both dependencies and devDependencies.`);
    }
  }
  return { clean: warnings.length === 0, totalDependencies: Object.keys(all).length, warnings };
}

export function auditWorkspaceDependencies(pkgs = []) {
  const warnings = [];
  let totalDependencies = 0;
  const versions = new Map();
  for (const entry of pkgs) {
    const name = entry.name || entry.pkg?.name || 'package.json';
    const audit = auditPackageDependencies(entry.pkg || {});
    totalDependencies += audit.totalDependencies;
    for (const w of audit.warnings) warnings.push(`[${name}] ${w}`);
    const all = { ...(entry.pkg?.dependencies || {}), ...(entry.pkg?.devDependencies || {}) };
    for (const [dep, ver] of Object.entries(all)) {
      if (versions.has(dep) && versions.get(dep) !== String(ver)) {
        warnings.push(`Version mismatch for \"${dep}\": ${versions.get(dep)} vs ${ver} in ${name}.`);
      } else versions.set(dep, String(ver));
    }
  }
  return { clean: warnings.length === 0, packagesScanned: pkgs.length, totalDependencies, warnings };
}

export async function runAgent(input = {}) {
  if (Array.isArray(input.pkgs) && input.pkgs.length) {
    return { status: 'completed', audit: auditWorkspaceDependencies(input.pkgs) };
  }
  return { status: 'completed', audit: auditPackageDependencies(input.pkg || {}) };
}
