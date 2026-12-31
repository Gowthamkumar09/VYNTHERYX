/**
 * Plugin marketplace foundation (#134): discovery + trust model only.
 * A catalog entry is metadata that must pass manifest validation;
 * installing/running third-party code is deliberately NOT implemented
 * here — that needs sandbox isolation (#3) first. Entries declare
 * permission scopes from a fixed allowlist; anything requesting
 * shell/network/secrets scopes is rejected from the catalog.
 */
export const PLUGIN_SCOPES = ['read:repo', 'read:reports', 'suggest:patch'] as const;
export type PluginScope = (typeof PLUGIN_SCOPES)[number];
export interface PluginCatalogEntry {
  name: string; version: string; description: string; author: string;
  scopes: PluginScope[]; homepage?: string; installable: false;
  trust: 'metadata-only';
}
export function validatePluginManifest(input: unknown): { ok: true; entry: PluginCatalogEntry } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const m = (input ?? {}) as Record<string, unknown>;
  const name = String(m.name ?? '');
  if (!/^[a-z0-9][a-z0-9._-]{1,60}$/.test(name)) errors.push('name must be lowercase slug 2-61 chars');
  const version = String(m.version ?? '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) errors.push('version must be semver x.y.z');
  const description = String(m.description ?? '').slice(0, 300);
  if (description.length < 10) errors.push('description too short');
  const author = String(m.author ?? '').slice(0, 80);
  if (!author) errors.push('author required');
  const rawScopes = Array.isArray(m.scopes) ? m.scopes.map(String) : [];
  const scopes = rawScopes.filter((s): s is PluginScope => (PLUGIN_SCOPES as readonly string[]).includes(s));
  if (scopes.length !== rawScopes.length) errors.push(`scopes must be subset of ${PLUGIN_SCOPES.join(', ')}`);
  let homepage: string | undefined;
  if (m.homepage !== undefined) {
    try { const u = new URL(String(m.homepage)); if (u.protocol !== 'https:') errors.push('homepage must be https'); else homepage = u.toString(); }
    catch { errors.push('homepage is not a URL'); }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, entry: { name, version, description, author, scopes, homepage, installable: false, trust: 'metadata-only' } };
}
/** Built-in catalog: first-party metadata entries, none installable. */
export const PLUGIN_CATALOG: PluginCatalogEntry[] = [
  { name: 'duplicate-code-scanner', version: '1.0.0', description: 'First-party duplicate code scanner agent (already in repo).', author: 'VYNTHERYX', scopes: ['read:repo'], installable: false, trust: 'metadata-only' },
  { name: 'security-scanner', version: '1.0.0', description: 'First-party security pattern scanner used by the daily loop.', author: 'VYNTHERYX', scopes: ['read:repo', 'suggest:patch'], installable: false, trust: 'metadata-only' },
];
