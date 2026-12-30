import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixSecurityText, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const RULES = [
  { id: 'google-api-key', severity: 'critical', re: /AIza[0-9A-Za-z\-_]{30,}/, message: 'Google API key literal in source; move it to a secret store and rotate it.' },
  { id: 'github-pat', severity: 'critical', re: /(ghp_|github_pat_)[A-Za-z0-9_]{20,}/, message: 'GitHub personal access token literal in source; revoke and rotate it.' },
  { id: 'openai-key', severity: 'critical', re: /\bsk-[A-Za-z0-9]{20,}/, message: 'API secret key literal in source; move it to a secret store and rotate it.' },
  { id: 'private-key', severity: 'critical', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, message: 'Private key material in source; remove it and rotate the key pair.' },
  {
    id: 'hardcoded-password', severity: 'high',
    re: /\b(?:password|passwd|pwd)\s*[:=]\s*['"](?!\s*['"]|\$\{|<|x{3,}['"]|changeme['"]|example|placeholder|your[-_])[^'"]{4,}['"]/i,
    message: 'Hardcoded password literal; read it from the environment or a secret store.',
  },
  { id: 'eval-usage', code: true, severity: 'medium', re: /\beval\s*\(/, message: 'eval() executes strings as code; parse data instead of evaluating it.' },
  { id: 'new-function', code: true, severity: 'medium', re: /\bnew\s+Function\s*\(/, message: 'new Function() is eval by another name; avoid compiling strings to code.' },
  {
    id: 'unsafe-inner-html', code: true, severity: 'high',
    re: /\.innerHTML\s*\+?=|dangerouslySetInnerHTML|document\.write\s*\(/,
    message: 'Unsanitized HTML injection sink (innerHTML/dangerouslySetInnerHTML/document.write); use textContent or sanitize.',
  },
  {
    id: 'sql-string-concat', code: true, severity: 'high',
    re: /\b(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^;\n]*(?:['"]\s*\+|\+\s*[A-Za-z_$]|\$\{)/i,
    message: 'SQL built by string concatenation/interpolation; use parameterized queries.',
  },
  {
    id: 'weak-crypto', code: true, severity: 'medium',
    re: /createHash\s*\(\s*['"](?:md5|sha1)['"]|createCipher\s*\(|\b(?:DES|RC4|MD5|SHA1)\b\s*\(/,
    message: 'Weak/deprecated cryptography (MD5/SHA1/DES/RC4/createCipher); use SHA-256+ and createCipheriv with a random IV.',
  },
  {
    id: 'cors-wildcard', code: true, severity: 'medium',
    re: /Access-Control-Allow-Origin['"]?\s*[:=,]\s*['"]\*['"]|\borigin\s*:\s*['"]\*['"]|cors\s*\(\s*\)/,
    message: 'CORS allows any origin (*); restrict to an explicit allowlist, especially with credentials.',
  },
  {
    id: 'weak-random', severity: 'high', code: true,
    re: /Math\.random\s*\(\s*\)[^;\n]*(?:token|secret|password|session|otp|auth|key)|(?:token|secret|password|session|otp|auth)[^;\n]*Math\.random\s*\(/i,
    message: 'Math.random() used for a security value; it is predictable — use crypto.randomBytes/randomUUID.',
  },
  {
    id: 'command-injection', code: true, severity: 'critical',
    re: /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\([^)]*(?:['"`]\s*\+|\+\s*[A-Za-z_$]|\$\{)|shell\s*:\s*true/,
    message: 'Shell command built from concatenated/interpolated input (or shell:true); pass an argument array with shell:false.',
  },
  {
    id: 'path-traversal-input', code: true, severity: 'high',
    re: /\b(?:readFile|readFileSync|createReadStream|sendFile|createWriteStream|writeFile|writeFileSync)\s*\([^)]*(?:req\.|request\.|params\.|query\.|body\.)/,
    message: 'Filesystem path taken directly from request input; resolve against an allowlisted base directory and reject escapes.',
  },
  {
    id: 'tls-verify-disabled', code: true, severity: 'high',
    re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    message: 'TLS certificate verification disabled; fix the certificate chain instead.',
  },
];

/**
 * Line-oriented static scan. Every match is reported with its 1-based line
 * number and severity. Rules run in declaration order (credential leaks
 * first), so findings[0] is the most severe class present.
 */
export function auditSecurityText(text) {
  const findings = [];
  const lines = String(text ?? '').split(/\r?\n/);
  for (const r of RULES) {
    lines.forEach((line, i) => {
      // Code-pattern rules ignore comment-only lines (mentioning eval in a
      // comment is not executing it); credential rules still scan comments,
      // because a leaked key in a comment is still leaked.
      if (r.code && /^\s*(\/\/|#|\*|\/\*)/.test(line)) return;
      if (r.re.test(line)) {
        findings.push({ rule: r.id, severity: r.severity, line: i + 1, message: r.message });
      }
    });
  }
  return findings;
}

export function summarizeFindings(findings) {
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) if (f.severity in bySeverity) bySeverity[f.severity] += 1;
  return bySeverity;
}

export async function runAgent(input = {}) {
  if (input.text) {
    const findings = auditSecurityText(input.text);
    const result = { status: findings.some((f) => f.severity === 'critical') ? 'failed' : 'completed', findings, bySeverity: summarizeFindings(findings) };
    if (input.fix) {
      const fix = autofixSecurityText(input.text);
      result.fix = { ...fix, verification: verifyFix(findings, auditSecurityText(fix.fixedSource), fix.applied) };
    }
    return result;
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  const entries = [];
  for (const full of walkSourceFiles(targetDir, /\.(m?js|ts|py|java|json|md|yml)$/)) {
    const rel = path.relative(targetDir, full);
    const content = fs.readFileSync(full, 'utf8');
    const fileFindings = auditSecurityText(content);
    for (const f of fileFindings) findings.push({ file: rel, ...f });
    if (input.fix && fileFindings.length) {
      const fix = autofixSecurityText(content);
      entries.push({ file: rel, fix, verification: verifyFix(fileFindings, auditSecurityText(fix.fixedSource), fix.applied) });
    }
  }
  const result = { status: findings.some((f) => f.severity === 'critical') ? 'failed' : 'completed', findings, bySeverity: summarizeFindings(findings) };
  if (input.fix) result.fix = aggregateFixes(entries);
  return result;
}
