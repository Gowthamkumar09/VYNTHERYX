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

export async function runAgent(input = {}) {
  return { status: 'completed', audit: auditPackageDependencies(input.pkg || { dependencies: { zod: '^3.24.0' } }) };
}
