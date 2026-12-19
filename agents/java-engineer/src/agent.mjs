import { loadManifest } from '../../_shared/validate-manifest.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

export function auditJavaSource(code, expectedClass) {
  const issues = [];
  if (/Runtime\.getRuntime\(\)\.exec/.test(code)) issues.push('Prefer ProcessBuilder with explicit arguments over Runtime.exec.');
  if (expectedClass && !new RegExp('class\\s+' + expectedClass + '\\b').test(code)) {
    issues.push(`Expected class declaration for ${expectedClass}`);
  }
  return { ok: issues.length === 0, issues };
}

export async function runAgent(input = {}) {
  const code = input.code || 'public class Main { public static void main(String[] args) {} }';
  return { status: 'completed', audit: auditJavaSource(code, input.expectedClass || 'Main') };
}
