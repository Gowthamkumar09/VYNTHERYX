#!/usr/bin/env node
/**
 * License scan over package-lock.json (Phase 14), zero-dependency.
 *
 *   node scripts/license-scan.mjs [lockfile] [--fail-on=strong,unknown,weak]
 *
 * Classifies every resolved dependency's SPDX license as permissive,
 * weak-copyleft (MPL/LGPL/EPL), strong-copyleft (GPL/AGPL/SSPL) or
 * unknown/missing, and flags the non-permissive ones by name@version.
 * Workspace/link entries are internal and skipped. SPDX expressions:
 * "A OR B" takes the least restrictive side (you may choose), "A AND B"
 * takes the most restrictive. Default: exit 1 on strong-copyleft or
 * unknown licenses; weak-copyleft is flagged but does not fail unless
 * listed in --fail-on. This reads lockfile metadata only — it is not
 * legal advice and does not fetch license texts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RANK = { permissive: 0, weak: 1, unknown: 2, strong: 3 };

export function classifyLicenseToken(token) {
  const t = token.trim().replace(/^\(|\)$/g, '');
  if (!t) return 'unknown';
  if (/^(AGPL|GPL|SSPL|EUPL|OSL|CPAL|RPL)/i.test(t)) return 'strong';
  if (/^(LGPL|MPL|EPL|CDDL|CPL|Artistic)/i.test(t)) return 'weak';
  if (
    /^(MIT|Apache-2\.0|BSD|ISC|0BSD|BlueOak|Unlicense|CC0|Zlib|Python-2\.0|WTFPL|MIT-0)/i.test(t)
  ) {
    return 'permissive';
  }
  return 'unknown';
}

export function classifyLicense(expression) {
  if (!expression || typeof expression !== 'string') return 'unknown';
  const orParts = expression.split(/\s+OR\s+/i);
  if (orParts.length > 1) {
    // Choice of license: least restrictive side governs.
    return orParts
      .map(classifyLicense)
      .sort((a, b) => RANK[a] - RANK[b])[0];
  }
  const andParts = expression.split(/\s+AND\s+/i);
  if (andParts.length > 1) {
    return andParts
      .map(classifyLicense)
      .sort((a, b) => RANK[b] - RANK[a])[0];
  }
  // "MIT/X11" style and WITH exceptions: classify the base token.
  return classifyLicenseToken(expression.split(/\s+WITH\s+/i)[0].split('/')[0]);
}

export function scanLockfile(lock) {
  const counts = { permissive: 0, weak: 0, strong: 0, unknown: 0, internal: 0 };
  const flagged = [];
  const byLicense = {};
  for (const [pkgPath, entry] of Object.entries(lock.packages ?? {})) {
    if (!pkgPath || entry.link || !pkgPath.includes('node_modules/')) {
      counts.internal++;
      continue;
    }
    const name = pkgPath.split('node_modules/').pop();
    const license = entry.license ?? null;
    const kind = classifyLicense(license);
    counts[kind]++;
    byLicense[license ?? '(missing)'] = (byLicense[license ?? '(missing)'] ?? 0) + 1;
    if (kind !== 'permissive') {
      flagged.push({ name, version: entry.version ?? null, license, kind, path: pkgPath, dev: Boolean(entry.dev) });
    }
  }
  flagged.sort((a, b) => RANK[b.kind] - RANK[a.kind] || a.name.localeCompare(b.name));
  return { total: counts.permissive + counts.weak + counts.strong + counts.unknown, counts, byLicense, flagged };
}

function main(argv) {
  let lockPath = 'package-lock.json';
  let failOn = ['strong', 'unknown'];
  for (const arg of argv) {
    if (arg.startsWith('--fail-on=')) failOn = arg.slice('--fail-on='.length).split(',').filter(Boolean);
    else lockPath = arg;
  }
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: `cannot read lockfile ${lockPath}: ${err.message}` }, null, 2));
    return 1;
  }
  const result = scanLockfile(lock);
  const failures = result.flagged.filter((f) => failOn.includes(f.kind));
  console.log(JSON.stringify({ ok: failures.length === 0, lockfile: lockPath, failOn, ...result, failures: failures.length }, null, 2));
  return failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
