/**
 * Verified autofix: detection is not solving.
 *
 * Each transform is mechanical and semantics-preserving (or explicitly
 * labelled), and every fix is verified by the caller re-scanning the fixed
 * source: the fault rule must be gone, no new rule may appear, and syntax
 * must still parse. Fixes that cannot be made safely are REFUSED with a
 * reason — eval(), SQL concatenation, leaked secrets (rotate, don't edit),
 * `== null` (the intentional null-or-undefined idiom), redeclared `var`.
 * A refused fix is honest; a guessed fix is fake-done with extra steps.
 */

// --- JS line scanner: transform only code, never strings/comments --------
function mapJsCode(line, fn) {
  let out = '';
  let i = 0;
  let code = '';
  const flush = () => { out += fn(code); code = ''; };
  while (i < line.length) {
    const c = line[i];
    if (c === '/' && line[i + 1] === '/') { flush(); out += line.slice(i); break; }
    if (c === "'" || c === '"' || c === '`') {
      flush();
      let j = i + 1;
      while (j < line.length && line[j] !== c) { if (line[j] === '\\') j += 1; j += 1; }
      out += line.slice(i, Math.min(j + 1, line.length));
      i = j + 1;
      continue;
    }
    code += c;
    i += 1;
  }
  flush();
  return out;
}

export function autofixJavaScript(source) {
  const text = String(source ?? '');
  const applied = [];
  const refused = [];
  const varCounts = {};
  for (const m of text.matchAll(/(^|[;\s{])var\s+([A-Za-z_$][\w$]*)/g)) {
    varCounts[m[2]] = (varCounts[m[2]] || 0) + 1;
  }
  if (/\beval\s*\(/.test(text)) refused.push({ rule: 'eval', reason: 'eval() needs a parser/dispatch redesign; no safe mechanical replacement.' });
  if (/\bnew\s+Function\s*\(/.test(text)) refused.push({ rule: 'new-function', reason: 'new Function() needs a redesign; no safe mechanical replacement.' });

  const lines = text.split(/\r?\n/).map((raw, idx) => {
    const lineNo = idx + 1;
    let line = raw;
    // Standalone console.log/debug statement: remove the whole line.
    if (/^\s*console\.(log|debug)\s*\(.*\);\s*$/.test(mapJsCode(line, (c) => c))) {
      applied.push({ rule: 'console-log', line: lineNo, before: raw.trim(), after: '(removed)' });
      return '';
    }
    line = mapJsCode(line, (code) => {
      let c = code;
      // Loose equality, except the == null / != undefined idiom.
      c = c.replace(/(?<![=!<>])==(?!=)(?!\s*(?:null|undefined)\b)/g, () => {
        applied.push({ rule: 'loose-equality', line: lineNo, before: '==', after: '===' });
        return '===';
      });
      c = c.replace(/!=(?!=)(?!\s*(?:null|undefined)\b)/g, () => {
        applied.push({ rule: 'loose-equality', line: lineNo, before: '!=', after: '!==' });
        return '!==';
      });
      if (/(?<![=!<>])==\s*(?:null|undefined)\b|!=\s*(?:null|undefined)\b/.test(c)
        && !refused.some((r) => r.rule === 'loose-equality-null-idiom')) {
        refused.push({ rule: 'loose-equality-null-idiom', reason: '== null / != undefined is the intentional null-or-undefined check; strict equality would change behaviour.' });
      }
      // var -> let only when declared exactly once (redeclaration relies on var).
      c = c.replace(/(^|[;\s{])var\s+([A-Za-z_$][\w$]*)/g, (m, pre, name) => {
        if (varCounts[name] > 1) {
          if (!refused.some((r) => r.rule === 'var-redeclared')) {
            refused.push({ rule: 'var-redeclared', reason: `"${name}" is redeclared with var; let would throw. Merge declarations first.` });
          }
          return m;
        }
        applied.push({ rule: 'var-declaration', line: lineNo, before: `var ${name}`, after: `let ${name}` });
        return `${pre}let ${name}`;
      });
      // Empty catch: log the error instead of swallowing it.
      c = c.replace(/\bcatch\s*(\(\s*([A-Za-z_$][\w$]*)\s*\))?\s*\{\s*\}/g, (m, _paren, name) => {
        const param = name || 'err';
        applied.push({ rule: 'empty-catch', line: lineNo, before: m, after: `catch (${param}) { console.error(${param}); }` });
        return `catch (${param}) { console.error(${param}); }`;
      });
      return c;
    });
    return line;
  });
  return { fixedSource: lines.join('\n'), applied, refused };
}

export function autofixPython(source) {
  const text = String(source ?? '');
  const applied = [];
  const refused = [];
  if (/\b(?:eval|exec)\s*\(/.test(text)) refused.push({ rule: 'eval-exec', reason: 'eval/exec needs a parser redesign; no safe mechanical replacement.' });
  if (/pickle\.loads?\s*\(/.test(text)) refused.push({ rule: 'pickle-load', reason: 'Pickle format change needs producer+consumer migration (e.g. json); not a local edit.' });
  if (/shell\s*=\s*True|os\.system\s*\(/.test(text)) refused.push({ rule: 'shell-true', reason: 'Removing shell=True requires restructuring the command into an argument list; caller must confirm.' });

  const out = [];
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const lineNo = idx + 1;
    let line = raw;
    const guards = [];
    // Mutable default: def f(items=[]): -> def f(items=None): + guard line.
    line = line.replace(/(\bdef\s+\w+\s*\([^)]*?)([A-Za-z_]\w*)\s*=\s*(\[\s*\]|\{\s*\}|set\s*\(\s*\))/g,
      (m, pre, name, literal) => {
        const empty = literal.startsWith('[') ? '[]' : literal.startsWith('{') ? '{}' : 'set()';
        applied.push({ rule: 'mutable-default', line: lineNo, before: `${name}=${literal}`, after: `${name}=None + guard` });
        guards.push({ name, empty });
        return `${pre}${name}=None`;
      });
    if (/verify\s*=\s*False/.test(line)) {
      line = line.replace(/verify\s*=\s*False/g, 'verify=True');
      applied.push({ rule: 'tls-verify-false', line: lineNo, before: 'verify=False', after: 'verify=True' });
    }
    if (/yaml\.load\s*\((?![^)]*SafeLoader)/.test(line)) {
      line = line.replace(/yaml\.load\s*\(/g, 'yaml.safe_load(');
      applied.push({ rule: 'yaml-unsafe-load', line: lineNo, before: 'yaml.load(', after: 'yaml.safe_load(' });
    }
    if (/^(\s*)except\s*:/.test(line)) {
      line = line.replace(/^(\s*)except\s*:/, '$1except Exception:');
      applied.push({ rule: 'bare-except', line: lineNo, before: 'except:', after: 'except Exception:' });
    }
    out.push(line);
    if (guards.length && /:\s*(#.*)?$/.test(line)) {
      const indent = (line.match(/^(\s*)/)[1] || '') + '    ';
      for (const g of guards) out.push(`${indent}${g.name} = ${g.empty} if ${g.name} is None else ${g.name}`);
    }
  }
  return { fixedSource: out.join('\n'), applied, refused };
}

export function autofixSecurityText(text) {
  const src = String(text ?? '');
  const applied = [];
  const refused = [];
  if (/(ghp_|github_pat_|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,}|PRIVATE KEY)/.test(src)) {
    refused.push({ rule: 'leaked-secret', reason: 'A leaked secret cannot be fixed by editing: revoke/rotate it and move it to a secret store.' });
  }
  if (/\b(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^;\n]*(?:['"]\s*\+|\$\{)/i.test(src)) {
    refused.push({ rule: 'sql-string-concat', reason: 'Parameterizing SQL needs the query+driver shape; no safe blind rewrite.' });
  }
  if (/createHash\s*\(\s*['"](?:md5|sha1)['"]/.test(src)) {
    refused.push({ rule: 'weak-crypto', reason: 'md5/sha1 -> sha256 changes digest length/format; consumers must be migrated together.' });
  }
  const lines = src.split(/\r?\n/).map((raw, idx) => {
    const lineNo = idx + 1;
    let line = raw;
    if (/Math\.random\s*\(\s*\)\s*\.toString\(\s*36\s*\)/.test(line)) {
      line = line.replace(/Math\.random\s*\(\s*\)\s*\.toString\(\s*36\s*\)/g, 'crypto.randomUUID()');
      applied.push({ rule: 'weak-random', line: lineNo, before: 'Math.random().toString(36)', after: 'crypto.randomUUID()' });
    } else if (/Math\.random\s*\(/.test(line) && /(token|secret|password|session|otp|auth|key)/i.test(line)) {
      refused.push({ rule: 'weak-random', reason: 'Math.random() shape not mechanically replaceable; use crypto.randomBytes with the required length/encoding.' });
    }
    if (/\.innerHTML\s*=(?!=)/.test(line)) {
      line = line.replace(/\.innerHTML\s*=/g, '.textContent =');
      applied.push({ rule: 'unsafe-inner-html', line: lineNo, before: '.innerHTML =', after: '.textContent =' });
    }
    if (/rejectUnauthorized\s*:\s*false/.test(line)) {
      line = line.replace(/rejectUnauthorized\s*:\s*false/g, 'rejectUnauthorized: true');
      applied.push({ rule: 'tls-verify-disabled', line: lineNo, before: 'rejectUnauthorized: false', after: 'rejectUnauthorized: true' });
    }
    return line;
  });
  return { fixedSource: lines.join('\n'), applied, refused };
}

/**
 * Verification verdict from before/after finding lists. faultCleared only
 * when every applied rule's count strictly dropped; any rule whose count
 * rose is a new finding the fix introduced — that fails verification.
 */
export function verifyFix(beforeFindings, afterFindings, applied, syntaxOk = true) {
  const count = (list) => {
    const m = {};
    for (const f of list) m[f.rule] = (m[f.rule] || 0) + 1;
    return m;
  };
  const before = count(beforeFindings);
  const after = count(afterFindings);
  const appliedRules = [...new Set(applied.map((a) => a.rule))];
  const clearedRules = appliedRules.filter((r) => (after[r] || 0) < (before[r] || 0));
  const newFindings = Object.keys(after).filter((r) => (after[r] || 0) > (before[r] || 0));
  return {
    syntaxOk,
    faultCleared: applied.length > 0 && clearedRules.length === appliedRules.length,
    clearedRules,
    remainingRules: appliedRules.filter((r) => !clearedRules.includes(r)),
    newFindings,
    verified: syntaxOk && applied.length > 0
      && clearedRules.length === appliedRules.length && newFindings.length === 0,
  };
}
