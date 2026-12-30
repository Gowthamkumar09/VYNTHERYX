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
  { id: 'jwt-decode-no-verify', code: true, severity: 'critical', re: /\bjwt\.decode\s*\(|\bdecodeJwt\s*\(/, message: 'JWT decoded without signature verification; anyone can forge claims — use jwt.verify with the expected algorithm/issuer.' },
  { id: 'timing-unsafe-compare', code: true, severity: 'high', re: /\b(?:token|secret|password|signature|apiKey|otp)\w*\s*===|===\s*\w*(?:token|secret|password|signature|apiKey|otp)\w*/i, message: 'Secret compared with === leaks length/prefix via timing; use crypto.timingSafeEqual on equal-length buffers.' },
  {
    id: 'cors-wildcard-credentials', code: true, severity: 'critical',
    re: /(?:origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*[:=,]\s*['"]\*['"])[^;]*(?:credentials\s*:\s*true|Access-Control-Allow-Credentials['"]?\s*[:=,]\s*['"]true['"])|(?:credentials\s*:\s*true)[^;]*(?:origin\s*:\s*['"]\*['"])/,
    message: 'CORS wildcard origin combined with credentials: any site can make credentialed requests; allowlist explicit origins.',
  },
  {
    id: 'cookie-missing-flags', code: true, severity: 'high',
    re: /\bres\.cookie\s*\((?![^;]*(?:httpOnly\s*:\s*true))[^;]*\)|Set-Cookie['"]?\s*[:=,]\s*['"][^'"]*(?<!HttpOnly)[;'"]/,
    message: 'Session cookie set without HttpOnly (and check Secure/SameSite); XSS can steal it — set httpOnly, secure, sameSite.',
  },
  {
    id: 'open-redirect', code: true, severity: 'high',
    re: /\bres\.redirect\s*\(\s*(?:req\.|request\.)(?:query|params|body)\b/,
    message: 'Redirect target taken directly from request input (open redirect for phishing); allowlist internal paths.',
  },
  {
    id: 'tls-verify-disabled', code: true, severity: 'high',
    re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    message: 'TLS certificate verification disabled; fix the certificate chain instead.',
  },
  { id: 'login-no-rate-limit', code: true, severity: 'high', re: /app\.post\(\s*['\"]\/login['\"](?![^;]*rateLimit)/, message: 'Login endpoint with no rate limiting invites credential stuffing; add a rate limiter / lockout.' },
  { id: 'xml-external-entity', code: true, severity: 'critical', re: /\bnoent\s*:\s*true|\bresolveEntities\s*:\s*true/, message: 'XML parser resolves external entities (XXE: file disclosure/SSRF); disable DTD/entity resolution.' },
  { id: 'http-url-literal', code: true, severity: 'medium', re: /http:\/\/(?!localhost|127\\.0\\.0\\.1)/, message: 'Plain http:// URL in source sends data unencrypted; use https://.' },
  { id: 'hardcoded-session-secret', code: true, severity: 'critical', re: /\bsecret\s*:\s*['\"][^'\"]{4,}['\"]/, message: 'Hardcoded session secret in source; anyone with the repo can forge sessions. Load it from the environment.' },
  { id: 'dotfiles-allow', code: true, severity: 'high', re: /dotfiles\s*:\s*['\"]allow['\"]/, message: 'Static server serves dotfiles (.env/.git) to anyone; set dotfiles: deny.' },
  { id: 'debug-endpoint', code: true, severity: 'high', re: /app\.(?:get|post|use)\(\s*['\"]\/(?:debug|actuator|__debug)/, message: 'Debug/actuator endpoint exposed in production leaks internals; remove it or gate it behind admin auth.' },
];

/**
 * Intra-file taint tracking (round 6, cross-function context): request
 * input assigned to a variable, propagated through assignments/templates,
 * then reaching a dangerous sink — including through a local helper
 * function whose parameter flows into a sink. Sanitizers (Number(),
 * parseInt(), path.basename(), sanitize/escape/validate calls) clear
 * taint; reassignment to a clean value clears it too. This is a
 * line-oriented approximation, labelled as such in the finding.
 */
const TAINT_SOURCE = /\b(?:req|request)\.(?:query|params|body|headers|cookies)\b|\bprocess\.argv\b/;
const SANITIZER = /\b(?:Number|parseInt|parseFloat|Boolean|encodeURIComponent)\s*\(|\bpath\.basename\s*\(|\b(?:sanitize|escape|validate|allowlist)\w*\s*\(|\w*Schema\.parse\s*\(|\.safeParse\s*\(/i;
const TAINT_SINK = /\b(?:exec|execSync|spawn|spawnSync|eval)\s*\(|\bnew\s+Function\s*\(|\b(?:readFile|readFileSync|createReadStream|sendFile|createWriteStream|writeFile|writeFileSync)\s*\(|\.query\s*\(|\b(?:db|client|pool|conn|connection|knex|prisma)\.(?:execute|raw)\s*\(|\.innerHTML\s*\+?=/;

/** Blank string/template literal text (keeping ${} interpolations) so
 *  code-as-text mentioning process.argv is not mistaken for a source. */
function stripLiteralText(line) {
  return line
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\$]|\$(?!\{))*`/g, (m) => {
      const interps = [...m.matchAll(/\$\{([^}]*)\}/g)].map((x) => x[1]);
      return interps.length ? `\`${interps.map((x) => '${' + x + '}').join('')}\`` : '``';
    });
}

/** The sink call itself (balanced parens), not the whole line — a tainted
 *  variable elsewhere on the line is not flowing into this sink. */
function sinkSegment(line) {
  const m = line.match(TAINT_SINK);
  if (!m) return '';
  let depth = 0;
  for (let i = m.index; i < line.length; i += 1) {
    if (line[i] === '(') depth += 1;
    else if (line[i] === ')') { depth -= 1; if (depth === 0) return line.slice(m.index, i + 1); }
  }
  return line.slice(m.index);
}

export function auditTaintFlow(text) {
  const findings = [];
  const lines = String(text ?? '').split(/\r?\n/);
  const tainted = new Map(); // var -> source line
  const helpers = new Map(); // fn name -> { params, sinkParams:Set }
  // Pass 1: local helpers whose parameter reaches a sink in their body.
  const declRe = /function\s+(\w+)\s*\(([^)]*)\)\s*\{([\s\S]*?)\n\}/g;
  for (const m of String(text ?? '').matchAll(declRe)) {
    const params = m[2].split(',').map((p) => p.trim().split('=')[0].trim()).filter(Boolean);
    const sinkParams = new Set(params.filter((p) =>
      m[3].split(/\r?\n/).some((l) => TAINT_SINK.test(l) && new RegExp(`\\b${p}\\b`).test(l))));
    if (sinkParams.size) helpers.set(m[1], { params, sinkParams });
  }
  const isTaintedExpr = (expr) => TAINT_SOURCE.test(expr)
    || [...tainted.keys()].some((v) => new RegExp(`\\b${v}\\b`).test(expr));
  lines.forEach((rawLine, i) => {
    if (/^\s*(\/\/|#|\*|\/\*)/.test(rawLine)) return;
    const line = stripLiteralText(rawLine);
    // Path-traversal guard: a startsWith(base + path.sep) check on a
    // tainted path clears it (the escape case is rejected before use).
    if (/\.startsWith\([^)]*path\.sep/.test(line)) {
      for (const v of [...tainted.keys()]) {
        if (new RegExp(`\\b${v}\\b`).test(line)) tainted.delete(v);
      }
    }
    // Destructuring from a source: const { file, cmd } = req.query;
    const destructure = line.match(/(?:const|let|var)\s*\{([^}]+)\}\s*=\s*(.+)/);
    if (destructure && TAINT_SOURCE.test(destructure[2])) {
      for (const part of destructure[1].split(',')) {
        const name = part.split(':').pop().trim().split('=')[0].trim();
        if (/^\w+$/.test(name)) tainted.set(name, i + 1);
      }
      return;
    }
    const assign = line.match(/(?:const|let|var)?\s*(\w+)\s*(?<![=!<>+\-*/%&|^])=(?!=)\s*(.+)/);
    // Sink check before assignment update so `x = exec(tainted)` still flags.
    if (TAINT_SINK.test(line)) {
      const segment = sinkSegment(line);
      const hit = [...tainted.entries()].find(([v]) => new RegExp(`\\b${v}\\b`).test(segment));
      if (hit && !SANITIZER.test(segment)) {
        findings.push({
          rule: 'taint-to-sink', severity: 'critical', line: i + 1,
          message: `Request input assigned at line ${hit[1]} reaches a dangerous sink at line ${i + 1} without sanitization (taint tracking); validate/allowlist it or use a safe API.`,
        });
      }
    }
    // Helper call with a tainted argument flowing into its sink parameter.
    for (const [name, helper] of helpers) {
      const call = line.match(new RegExp(`\\b${name}\\s*\\(([^)]*)\\)`));
      if (!call || new RegExp(`function\\s+${name}\\b`).test(line)) continue;
      const args = call[1].split(',').map((a) => a.trim());
      helper.params.forEach((param, idx) => {
        if (helper.sinkParams.has(param) && args[idx] && isTaintedExpr(args[idx]) && !SANITIZER.test(args[idx])) {
          findings.push({
            rule: 'taint-to-sink', severity: 'critical', line: i + 1,
            message: `Request input passed to ${name}() at line ${i + 1} flows into a dangerous sink inside ${name} (cross-function taint); sanitize before the call.`,
          });
        }
      });
    }
    if (assign && !/^(?:if|while|for|return)$/.test(assign[1])) {
      const [, name, expr] = assign;
      if (SANITIZER.test(expr)) tainted.delete(name);
      else if (isTaintedExpr(expr)) tainted.set(name, tainted.get(name) ?? i + 1);
      else if (/^(?:const|let|var)\b/.test(line.trim()) || tainted.has(name)) tainted.delete(name);
    }
  });
  return findings;
}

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
  findings.push(...auditTaintFlow(text));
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
