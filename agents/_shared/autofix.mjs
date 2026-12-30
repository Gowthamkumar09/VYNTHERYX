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

// --- JS line scanner: transform only code, never strings/comments/regex ---
function mapJsCode(line, fn) {
  let out = '';
  let i = 0;
  let code = '';
  const flush = () => { out += fn(code); code = ''; };
  // A `/` starts a regex literal only where a value is expected: after an
  // operator/opening delimiter/start, not after an identifier/number/`)`.
  const regexAllowed = () => {
    const prev = (out + code).trimEnd().slice(-1);
    return prev === '' || '(,=:[!&|?;{}+-*%<>^~'.includes(prev)
      || /\b(return|typeof|case|in|of)$/.test((out + code).trimEnd());
  };
  while (i < line.length) {
    const c = line[i];
    if (c === '/' && line[i + 1] === '/') { flush(); out += line.slice(i); break; }
    if (c === '/' && line[i + 1] !== '*' && regexAllowed()) {
      // Regex literal: copy verbatim (escapes + character classes handled),
      // so /==|!=/ or /\beval\s*\(/ is never rewritten or flagged as code.
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < line.length) {
        const ch = line[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { closed = true; break; }
        j += 1;
      }
      if (closed) {
        flush();
        let k = j + 1;
        while (k < line.length && /[a-z]/i.test(line[k])) k += 1; // flags
        out += line.slice(i, k);
        i = k;
        continue;
      }
    }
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

/** Code-only view of a source (strings/comments/regex blanked per line). */
function jsCodeOnly(text) {
  return text.split(/\r?\n/).map((line) => {
    let seen = '';
    mapJsCode(line, (code) => { seen += `${code} `; return code; });
    return seen;
  }).join('\n');
}

export function autofixJavaScript(source) {
  const text = String(source ?? '');
  const applied = [];
  const refused = [];
  const varCounts = {};
  const codeOnly = jsCodeOnly(text);
  for (const m of codeOnly.matchAll(/(^|[;\s{])var\s+([A-Za-z_$][\w$]*)/g)) {
    varCounts[m[2]] = (varCounts[m[2]] || 0) + 1;
  }
  if (/\beval\s*\(/.test(codeOnly)) refused.push({ rule: 'eval', reason: 'eval() needs a parser/dispatch redesign; no safe mechanical replacement.' });
  if (/\bnew\s+Function\s*\(/.test(codeOnly)) refused.push({ rule: 'new-function', reason: 'new Function() needs a redesign; no safe mechanical replacement.' });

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

// --- Round 4: verified autofix for the remaining agents -------------------
// Same contract everywhere: mechanical transform + caller re-audits the
// fixed output (verifyFix), unsafe fixes REFUSED with a reason. Analysis
// agents with nothing mechanical to fix return refusals, never invented
// evidence, scores, alt text, versions or secrets.

export function autofixFrontendMarkup(html, file = 'index.html') {
  let src = String(html ?? '');
  const applied = [];
  const refused = [];
  if (/<img\b(?![^>]*\balt\s*=)[^>]*>/i.test(src)) {
    refused.push({ rule: 'img-alt', reason: 'Alt text describes the image content; inventing it would be fake accessibility. A human must write it (or mark decorative).' });
  }
  if (/<(input|select|textarea)\b/i.test(src)) {
    refused.push({ rule: 'form-label', reason: 'Label text is user-facing copy; a human must name the field. Placeholder is not a label.' });
  }
  src = src.replace(/<html(?=[\s>])(?![^>]*\blang=)([^>]*)>/i, (m, rest) => {
    applied.push({ rule: 'html-lang', before: m, after: `<html lang="en"${rest}>` });
    return `<html lang="en"${rest}>`;
  });
  if (file.endsWith('.html') && !/name=["']viewport["']/i.test(src) && /<head\b[^>]*>/i.test(src)) {
    src = src.replace(/<head\b[^>]*>/i, (m) => {
      applied.push({ rule: 'responsive-viewport', before: m, after: `${m}<meta name="viewport" content="width=device-width, initial-scale=1">` });
      return `${m}<meta name="viewport" content="width=device-width, initial-scale=1">`;
    });
  }
  // target=_blank: add/merge rel=noopener noreferrer (no behaviour change
  // beyond closing the window.opener hole).
  src = src.replace(/<a\b([^>]*)>/gi, (m, attrs) => {
    if (!/target\s*=\s*["']_blank["']/i.test(attrs) || /rel\s*=\s*["'][^"']*noopener/i.test(attrs)) return m;
    applied.push({ rule: 'target-blank-rel', before: m, after: 'rel includes noopener noreferrer' });
    if (/rel\s*=\s*["']([^"']*)["']/i.test(attrs)) {
      return `<a${attrs.replace(/rel\s*=\s*(["'])([^"']*)\1/i, (mm, q, v) => `rel=${q}${v} noopener noreferrer${q}`)}>`;
    }
    return `<a${attrs} rel="noopener noreferrer">`;
  });
  // Buttons outside a <form>: type="button" is exactly the current
  // behaviour made explicit. Inside a form it could cancel an intended
  // submit, so those are refused.
  let inForm = false;
  src = src.split(/(<\/?form\b[^>]*>)/gi).map((chunk) => {
    if (/^<form\b/i.test(chunk)) { inForm = true; return chunk; }
    if (/^<\/form/i.test(chunk)) { inForm = false; return chunk; }
    return chunk.replace(/<button\b([^>]*)>/gi, (m, attrs) => {
      if (/\btype\s*=/.test(attrs)) return m;
      if (inForm) {
        if (!refused.some((r) => r.rule === 'button-type')) {
          refused.push({ rule: 'button-type', reason: 'Button inside a form may intend submit; type="button" would cancel it. Human must choose submit vs button.' });
        }
        return m;
      }
      applied.push({ rule: 'button-type', before: m, after: `<button type="button"${attrs}>` });
      return `<button type="button"${attrs}>`;
    });
  }).join('');
  return { fixedSource: src, applied, refused };
}

export function autofixCiWorkflow(yamlInput) {
  let yaml = String(yamlInput ?? '');
  const applied = [];
  const refused = [];
  if (/permissions:\s*write-all\b/.test(yaml)) {
    refused.push({ rule: 'permissions-write-all', reason: 'Scoping write-all needs knowing which scopes the workflow truly writes; contents:read could break releases. Owner must scope it.' });
  }
  if (/uses:\s*[^\s#]+@(main|master|HEAD)\b/.test(yaml)) {
    refused.push({ rule: 'action-branch-pin', reason: 'Pinning a branch-tracked action needs the current commit SHA from upstream; inventing one would break or fake the pin.' });
  }
  // Duplicate cron lines inside one workflow: keep the first, drop repeats.
  const seenCrons = new Set();
  yaml = yaml.split(/\r?\n/).filter((line) => {
    const m = line.match(/cron:\s*['"]?([^'"\n]+?)['"]?\s*$/);
    if (!m) return true;
    const cron = m[1].trim();
    if (seenCrons.has(cron)) {
      applied.push({ rule: 'duplicate-cron', before: line.trim(), after: '(removed duplicate)' });
      return false;
    }
    seenCrons.add(cron);
    return true;
  }).join('\n');
  const lines = yaml.split(/\r?\n/);
  const insertAfter = (idx, block, rule) => { lines.splice(idx + 1, 0, ...block); applied.push({ rule, before: lines[idx], after: block.join(' / ') }); };
  if (!/^\s*permissions:/m.test(yaml)) {
    const onIdx = lines.findIndex((l) => /^on:\s*$/.test(l));
    const jobsIdx = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    // Top-level block must sit outside `on:`; place before jobs: (or append).
    const at = jobsIdx >= 0 ? jobsIdx - 1 : lines.length - 1;
    if (at >= 0 && onIdx !== at) insertAfter(at, ['permissions:', '  contents: read'], 'missing-permissions');
    else { lines.push('permissions:', '  contents: read'); applied.push({ rule: 'missing-permissions', before: '(none)', after: 'permissions: contents: read' }); }
  }
  if (!/^\s*concurrency:/m.test(lines.join('\n'))) {
    const jobsIdx = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    const block = ['concurrency:', '  group: ${{ github.workflow }}-${{ github.ref }}', '  cancel-in-progress: false'];
    if (jobsIdx >= 0) insertAfter(jobsIdx - 1, block, 'missing-concurrency');
    else { lines.push(...block); applied.push({ rule: 'missing-concurrency', before: '(none)', after: block.join(' / ') }); }
  }
  // Per-job timeout: insert after each runs-on with matching indent.
  const out = [];
  for (const line of lines) {
    out.push(line);
    const m = line.match(/^(\s*)runs-on:/);
    if (m && !lines.some((l) => /timeout-minutes:/.test(l))) {
      out.push(`${m[1]}timeout-minutes: 30`);
      applied.push({ rule: 'missing-timeout', before: line.trim(), after: 'timeout-minutes: 30' });
    }
  }
  return { fixedSource: out.join('\n'), applied, refused };
}

export function autofixDockerfile(content) {
  let src = String(content ?? '');
  const applied = [];
  const refused = [];
  if (/^FROM\s+\S+:latest\b/m.test(src) || /^FROM\s+[^\s:@]+\s*$/m.test(src)) {
    refused.push({ rule: 'base-image-unpinned', reason: 'Pinning needs choosing a real version/digest that exists upstream; guessing a tag can break the build.' });
  }
  if (/^USER\s+(root|0)\s*$/m.test(src)) {
    refused.push({ rule: 'runs-as-root', reason: 'Switching user needs the app user to exist and own its files; a blind USER edit can break startup. Create the user first.' });
  }
  if (!/^HEALTHCHECK/m.test(src)) {
    refused.push({ rule: 'missing-healthcheck', reason: 'A healthcheck needs the real health endpoint/port; inventing one probes the wrong thing.' });
  }
  // npm install -> npm ci only when a lockfile is copied in (ci requires it).
  if (/\bnpm install\b/.test(src)) {
    if (/package-lock\.json/.test(src)) {
      src = src.replace(/\bnpm install\b/g, 'npm ci');
      applied.push({ rule: 'npm-install-not-ci', before: 'npm install', after: 'npm ci (lockfile present)' });
    } else {
      refused.push({ rule: 'npm-install-not-ci', reason: 'npm ci requires a committed package-lock.json copied into the image; none is referenced.' });
    }
  }
  // Node base image ships a `node` user: adding USER node before CMD is
  // mechanical when no USER is set in the final stage.
  const froms = [...src.matchAll(/^FROM\s+(\S+)/gm)];
  const finalBase = froms.length ? froms[froms.length - 1][1] : '';
  if (/^node([:@]|$)/.test(finalBase) && !/^USER\s+/m.test(src.split(/^FROM\s+/m).pop())) {
    if (/^CMD\s+/m.test(src)) {
      src = src.replace(/^CMD\s+/m, 'USER node\nCMD ');
      applied.push({ rule: 'no-nonroot-user', before: '(no USER)', after: 'USER node (built into node base image)' });
    }
  }
  return { fixedSource: src, applied, refused };
}

export function autofixPackageDependencies(pkg = {}) {
  const fixedPkg = JSON.parse(JSON.stringify(pkg ?? {}));
  const applied = [];
  const refused = [];
  for (const [name, ver] of Object.entries(fixedPkg.dependencies || {})) {
    if (fixedPkg.devDependencies?.[name]) {
      delete fixedPkg.devDependencies[name];
      applied.push({ rule: 'duplicate-dependency', before: `${name} in dependencies+devDependencies`, after: `${name} kept in dependencies only` });
    }
    if (['*', 'latest', ''].includes(String(ver).trim())) {
      refused.push({ rule: 'unpinned-dependency', reason: `"${name}" is unpinned; choosing a version needs a registry lookup + compatibility check, not a guess.` });
    }
  }
  for (const [name, ver] of Object.entries(fixedPkg.devDependencies || {})) {
    if (['*', 'latest', ''].includes(String(ver).trim())) {
      refused.push({ rule: 'unpinned-dependency', reason: `"${name}" is unpinned; choosing a version needs a registry lookup + compatibility check, not a guess.` });
    }
  }
  if (!fixedPkg.license) {
    refused.push({ rule: 'missing-license', reason: 'License is a legal choice by the owner; the agent must not pick one.' });
  }
  return { fixedPkg, applied, refused };
}

export function autofixSqlMigration(sql) {
  const src = String(sql ?? '');
  const applied = [];
  const refused = [];
  if (/\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/i.test(src) || /\bTRUNCATE\b/i.test(src)) {
    refused.push({ rule: 'destructive-drop', reason: 'Destructive DDL cannot be auto-fixed; it needs a backup/rollback decision by a human.' });
  }
  if (/\bDELETE\s+FROM\b(?![^;]*\bWHERE\b)/i.test(src)) {
    refused.push({ rule: 'delete-without-where', reason: 'The intended WHERE condition is unknown; inventing one deletes the wrong rows.' });
  }
  // FK columns without an index: append CREATE INDEX IF NOT EXISTS.
  const indexed = new Set([...src.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w."'`[\]]+\s+ON\s+["'`[]?([\w.]+)["'`\]]?\s*\(([^)]+)\)/gi)]
    .flatMap((m) => m[2].split(',').map((c) => `${m[1].toLowerCase()}.${c.trim().replace(/["'`[\]]/g, '').split(/\s+/)[0].toLowerCase()}`)));
  const additions = [];
  for (const table of src.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`[]?([\w.]+)["'`\]]?\s*\(([\s\S]*?)\)\s*;/gi)) {
    for (const col of table[2].matchAll(/["'`[]?(\w+)["'`\]]?\s+\w+(?:\s*\(\s*\d+\s*\))?[^,]*?\bREFERENCES\s+["'`[]?[\w.]+/gi)) {
      const key = `${table[1].toLowerCase()}.${col[1].toLowerCase()}`;
      if (!indexed.has(key)) {
        const idx = `idx_${table[1].replace(/\W/g, '_')}_${col[1]}`;
        additions.push(`CREATE INDEX IF NOT EXISTS ${idx} ON ${table[1]}(${col[1]});`);
        applied.push({ rule: 'fk-without-index', before: `${table[1]}.${col[1]} REFERENCES (no index)`, after: additions[additions.length - 1] });
        indexed.add(key);
      }
    }
    for (const fk of table[2].matchAll(/FOREIGN\s+KEY\s*\(\s*["'`[]?(\w+)/gi)) {
      const key = `${table[1].toLowerCase()}.${fk[1].toLowerCase()}`;
      if (!indexed.has(key)) {
        const idx = `idx_${table[1].replace(/\W/g, '_')}_${fk[1]}`;
        additions.push(`CREATE INDEX IF NOT EXISTS ${idx} ON ${table[1]}(${fk[1]});`);
        applied.push({ rule: 'fk-without-index', before: `${table[1]}.${fk[1]} FOREIGN KEY (no index)`, after: additions[additions.length - 1] });
        indexed.add(key);
      }
    }
  }
  const fixedSource = additions.length ? `${src.replace(/\s*$/, '')}\n${additions.join('\n')}\n` : src;
  return { fixedSource, applied, refused };
}

export function autofixMarkdown(markdown) {
  const md = String(markdown ?? '');
  const applied = [];
  const refused = [];
  const lines = md.split(/\r?\n/);
  let inFence = false;
  let fenceMarker = '```';
  let prevHeading = 0;
  let h1Seen = false;
  const out = lines.map((line, i) => {
    const fence = line.match(/^(\s*)(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      if (!inFence) {
        inFence = true; fenceMarker = fence[2];
        if (!fence[3]) {
          // Infer only from obvious content on the next non-empty line.
          const next = lines.slice(i + 1).find((l) => l.trim()) || '';
          const lang = /^\s*(\$|npm |npx |git |cd |mkdir |curl |docker |node )/.test(next) ? 'bash'
            : /^\s*(import |from |def |print\()/.test(next) ? 'python'
            : /^\s*(const |let |function |import .* from)/.test(next) ? 'js' : 'text';
          applied.push({ rule: 'code-fence-language', line: i + 1, before: line, after: `${fence[1]}${fence[2]}${lang}` });
          return `${fence[1]}${fence[2]}${lang}`;
        }
      } else inFence = false;
      return line;
    }
    if (inFence) return line;
    let fixed = line.replace(/\[\]\(([^)\s]+)\)/g, (m, target) => {
      applied.push({ rule: 'empty-link-text', line: i + 1, before: m, after: `[${target}](${target})` });
      return `[${target}](${target})`;
    });
    const h = fixed.match(/^(#{1,6})(\s+.+)$/);
    if (h) {
      let level = h[1].length;
      if (level === 1 && h1Seen) {
        applied.push({ rule: 'heading-structure', line: i + 1, before: fixed, after: `##${h[2]}` });
        level = 2; fixed = `##${h[2]}`;
      } else if (prevHeading && level > prevHeading + 1) {
        const demoted = prevHeading + 1;
        applied.push({ rule: 'heading-structure', line: i + 1, before: fixed, after: `${'#'.repeat(demoted)}${h[2]}` });
        level = demoted; fixed = `${'#'.repeat(demoted)}${h[2]}`;
      }
      if (level === 1) h1Seen = true;
      prevHeading = level;
    }
    return fixed;
  });
  if (inFence) {
    out.push(fenceMarker);
    applied.push({ rule: 'code-fence-unclosed', before: '(EOF inside fence)', after: `appended ${fenceMarker}` });
  }
  if (/\]\((?!https?:|mailto:|#)[^)]+\)/.test(md)) {
    // Broken-link judgement needs the filesystem; the agent verifies.
  }
  return { fixedSource: out.join('\n'), applied, refused };
}

export function autofixRoutes(routes = []) {
  const list = Array.isArray(routes) ? routes : [];
  const applied = [];
  const refused = [];
  const seenExact = new Set();
  const fixedRoutes = [];
  for (const r of list) {
    const method = String(r?.method || 'GET').toUpperCase();
    const path = String(r?.path || '');
    const key = `${method} ${path}`;
    if (seenExact.has(key)) {
      applied.push({ rule: 'duplicate-route', before: key, after: '(exact duplicate removed)' });
      continue;
    }
    seenExact.add(key);
    fixedRoutes.push({ ...r });
  }
  const shapeSeen = new Map();
  for (const r of fixedRoutes) {
    const shape = `${String(r.method || 'GET').toUpperCase()} ${String(r.path || '').replace(/:[^/]+/g, ':param').replace(/\{[^}]+\}/g, ':param')}`;
    if (shapeSeen.has(shape)) {
      refused.push({ rule: 'duplicate-route', reason: `${shape} duplicates ${shapeSeen.get(shape)} with a different param name; which handler wins is a human decision.` });
    } else shapeSeen.set(shape, r.path);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(r.method || '').toUpperCase())
      && !(r.auth || r.authenticated || r.requiresAuth)) {
      refused.push({ rule: 'mutating-route-no-auth', reason: `${r.method} ${r.path} may be intentionally public; adding auth is a product/security decision, not a mechanical edit.` });
    }
  }
  if (!fixedRoutes.some((r) => String(r.path || '').replace(/\/$/, '').endsWith('/health'))) {
    fixedRoutes.push({ method: 'GET', path: '/health' });
    applied.push({ rule: 'missing-health-route', before: '(no health route)', after: 'GET /health added to spec (handler must be implemented)' });
  }
  return { fixedRoutes, applied, refused };
}

export function autofixTestSource(code) {
  const src = String(code ?? '');
  const applied = [];
  const refused = [];
  if (/\.(?:skip|todo)\s*\(/.test(src)) {
    refused.push({ rule: 'skipped-test', reason: 'Un-skipping runs a test someone disabled, possibly because it fails; a human must confirm it should run.' });
  }
  if (/assert\.(?:ok|equal|strictEqual)\s*\(\s*(?:true|1\s*,\s*1|'x'\s*,\s*'x')/.test(src)) {
    refused.push({ rule: 'tautological-assertion', reason: 'A real assertion needs the behaviour under test; inventing one is fake coverage.' });
  }
  const fixedSource = src.replace(/\b(test|it|describe)\.only\s*\(/g, (m, name) => {
    applied.push({ rule: 'focused-test', before: m, after: `${name}(` });
    return `${name}(`;
  });
  return { fixedSource, applied, refused };
}

export function autofixCSource(code) {
  let src = String(code ?? '');
  const applied = [];
  const refused = [];
  if (/\bstrcat\s*\(/.test(src)) refused.push({ rule: 'strcat', reason: 'strncat needs the remaining buffer size, which is not derivable from the call alone.' });
  if (/\bsystem\s*\(/.test(src)) refused.push({ rule: 'system-call', reason: 'Replacing system() needs the command split into exec arguments by a human.' });
  if (/\bmalloc\s*\(/.test(src)) refused.push({ rule: 'malloc-unchecked', reason: 'Inserting a NULL check needs the error-handling path for this function.' });
  src = src.replace(/\bgets\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (m, buf) => {
    applied.push({ rule: 'gets', before: m, after: `fgets(${buf}, sizeof(${buf}), stdin)` });
    return `fgets(${buf}, sizeof(${buf}), stdin)`;
  });
  src = src.replace(/\bstrcpy\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^()]+?)\)/g, (m, dst, srcArg) => {
    applied.push({ rule: 'strcpy', before: m, after: `snprintf(${dst}, sizeof(${dst}), "%s", ${srcArg.trim()})` });
    return `snprintf(${dst}, sizeof(${dst}), "%s", ${srcArg.trim()})`;
  });
  src = src.replace(/\bsprintf\s*\(\s*([A-Za-z_]\w*)\s*,/g, (m, buf) => {
    applied.push({ rule: 'sprintf', before: m, after: `snprintf(${buf}, sizeof(${buf}),` });
    return `snprintf(${buf}, sizeof(${buf}),`;
  });
  return { fixedSource: src, applied, refused };
}

export function autofixCppSource(code, file = 'main.cpp') {
  let src = String(code ?? '');
  const applied = [];
  const refused = [];
  if (/\b(strcpy|strcat|sprintf|gets)\s*\(/.test(src)) {
    refused.push({ rule: 'unsafe-c-string', reason: 'C++ fix is std::string/std::snprintf with ownership changes; not a blind rename.' });
  }
  if (/#include\s*<bits\/stdc\+\+\.h>/.test(src)) {
    refused.push({ rule: 'bits-header', reason: 'Replacing bits header needs knowing which std headers this file actually uses.' });
  }
  const isHeader = /\.hp*$/.test(file) || /\.hxx$/.test(file);
  if (isHeader && !/#pragma\s+once|#ifndef\s+/.test(src)) {
    src = `#pragma once\n${src}`;
    applied.push({ rule: 'missing-include-guard', before: '(no guard)', after: '#pragma once prepended' });
  }
  src = src.replace(/\(\s*(int|char|float|double|long)\s*\)\s*([A-Za-z_]\w*)/g, (m, type, name) => {
    applied.push({ rule: 'c-style-cast', before: m, after: `static_cast<${type}>(${name})` });
    return `static_cast<${type}>(${name})`;
  });
  return { fixedSource: src, applied, refused };
}

export function autofixJavaSource(code) {
  let src = String(code ?? '');
  const applied = [];
  const refused = [];
  if (/\.printStackTrace\s*\(/.test(src)) {
    refused.push({ rule: 'print-stack-trace', reason: 'Logging fix needs the project logger choice; printStackTrace removal alone would swallow the error.' });
  }
  if (/System\.(out|err)\.print/.test(src)) {
    refused.push({ rule: 'system-out', reason: 'Replacing System.out needs the project logger; deleting prints loses diagnostics.' });
  }
  src = src.replace(/catch\s*\(\s*([A-Za-z_][\w.]*)\s+([A-Za-z_]\w*)\s*\)\s*\{\s*\}/g, (m, type, name) => {
    applied.push({ rule: 'empty-catch', before: m, after: `catch (${type} ${name}) { throw new IllegalStateException(${name}); }` });
    return `catch (${type} ${name}) { throw new IllegalStateException(${name}); }`;
  });
  return { fixedSource: src, applied, refused };
}

export function autofixExperimentConfig(cfg = {}) {
  const fixedConfig = { ...(cfg ?? {}) };
  const applied = [];
  const refused = [];
  if (fixedConfig.seed === undefined || fixedConfig.seed === null) {
    fixedConfig.seed = 42;
    applied.push({ rule: 'missing-seed', before: 'seed: (unset)', after: 'seed: 42 (deterministic default, applies next run)' });
  }
  const featureKey = Array.isArray(fixedConfig.featureNames) ? 'featureNames'
    : Array.isArray(fixedConfig.features) ? 'features' : null;
  if (featureKey && fixedConfig.target
    && fixedConfig[featureKey].some((f) => String(f).toLowerCase() === String(fixedConfig.target).toLowerCase())) {
    fixedConfig[featureKey] = fixedConfig[featureKey]
      .filter((f) => String(f).toLowerCase() !== String(fixedConfig.target).toLowerCase());
    applied.push({ rule: 'target-leakage', before: `target "${fixedConfig.target}" in ${featureKey}`, after: 'target removed from features' });
  }
  if (fixedConfig.timeSeries && fixedConfig.shuffledSplit) {
    fixedConfig.shuffledSplit = false;
    applied.push({ rule: 'temporal-leakage', before: 'shuffledSplit: true on time-series', after: 'shuffledSplit: false (split by time next run)' });
  }
  if (Number(fixedConfig.classImbalanceRatio) > 10 && !fixedConfig.stratified && !fixedConfig.classWeight) {
    fixedConfig.stratified = true;
    applied.push({ rule: 'class-imbalance', before: 'no stratification/weighting', after: 'stratified: true (next run)' });
  }
  if (fixedConfig.fitOnFullData || fixedConfig.trainedOnTestSet || fixedConfig.testSetUsedForTuning || fixedConfig.normalizedBeforeSplit) {
    refused.push({ rule: 'data-leakage', reason: 'Leakage already in the trained model cannot be undone by flipping a config flag; retrain with a clean pipeline.' });
  }
  return { fixedConfig, applied, refused };
}

export function autofixPromptSchema(spec = {}) {
  const fixedSpec = JSON.parse(JSON.stringify(spec ?? {}));
  const applied = [];
  const refused = [];
  const system = String(fixedSpec.systemInstruction || '');
  if (/ignore (all )?(previous|prior) instructions|reveal the system prompt/i.test(String(fixedSpec.prompt || ''))
    && !/never|do not|must not/i.test(String(fixedSpec.prompt || ''))) {
    refused.push({ rule: 'injection-risk', reason: 'Injection text in the prompt must be isolated/removed by the caller; editing around it does not make untrusted text safe.' });
  }
  const additions = [];
  if (!/only (use|answer from)|provided context|say (you )?don'?t know|unknown/i.test(system)) {
    additions.push('Answer based only on the provided context and cite sources; do not invent facts — if unknown, say so.');
    applied.push({ rule: 'missing-grounding', before: '(no grounding instruction)', after: additions[additions.length - 1] });
  }
  if (!fixedSpec.expectJson && !/json|table|sections|format/i.test(system)) {
    additions.push('Respond in the exact format requested, with no extra commentary.');
    applied.push({ rule: 'missing-output-format', before: '(no output-format instruction)', after: additions[additions.length - 1] });
  }
  if (additions.length) {
    fixedSpec.systemInstruction = `${system.trim()} ${additions.join(' ')}`.trim();
  }
  if (fixedSpec.jsonSchema?.type === 'object' && fixedSpec.expectJson
    && fixedSpec.jsonSchema.additionalProperties === undefined) {
    fixedSpec.jsonSchema.additionalProperties = false;
    applied.push({ rule: 'additional-properties-unset', before: 'additionalProperties: (unset)', after: 'additionalProperties: false' });
  }
  const declared = new Set(Object.keys(fixedSpec.jsonSchema?.properties || {}));
  const undeclared = (fixedSpec.jsonSchema?.required || []).filter((r) => declared.size && !declared.has(r));
  if (undeclared.length) {
    refused.push({ rule: 'required-not-declared', reason: `Required field(s) ${undeclared.join(', ')} have no declared type; inventing a type could reject valid output.` });
  }
  return { fixedSpec, applied, refused };
}

export function autofixBranchName(name) {
  const raw = String(name ?? '');
  const applied = [];
  const refused = [];
  let fixed = raw.trim().toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[~^:?*[\]\\!]+/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.lock$/, '')
    .replace(/-+/g, '-');
  const prefixes = ['feat', 'feature', 'fix', 'bugfix', 'hotfix', 'docs', 'chore', 'refactor', 'test', 'ci', 'build', 'perf', 'security', 'release'];
  const [head, ...rest] = fixed.split('/');
  if (fixed && !rest.length && !['main', 'master', 'develop', 'dev', 'staging', 'production'].includes(fixed)) {
    fixed = `fix/${fixed}`;
    applied.push({ rule: 'branch-no-prefix', before: raw, after: fixed });
  } else if (fixed && rest.length && !prefixes.includes(head)) {
    refused.push({ rule: 'branch-unknown-prefix', reason: `Prefix "${head}" is not a known type; renaming it changes the branch intent.` });
  }
  if (fixed !== raw && !applied.length) {
    applied.push({ rule: 'branch-format', before: raw, after: fixed });
  }
  return { fixedBranch: fixed, applied, refused };
}

export function autofixQualityFiles(files = []) {
  const applied = [];
  const refused = [];
  const fixedFiles = (Array.isArray(files) ? files : []).map((f) => {
    const content = String(f?.content ?? f?.source ?? '');
    let fixed = content.replace(/[ \t]+$/gm, '');
    if (fixed !== content) applied.push({ rule: 'trailing-whitespace', file: f.path || f.file, before: 'trailing spaces', after: 'stripped' });
    const collapsed = fixed.replace(/\n{4,}/g, '\n\n\n');
    if (collapsed !== fixed) { applied.push({ rule: 'excess-blank-lines', file: f.path || f.file, before: '4+ blank lines', after: 'max 2 blank lines' }); fixed = collapsed; }
    if (fixed && !fixed.endsWith('\n')) { fixed += '\n'; applied.push({ rule: 'missing-final-newline', file: f.path || f.file, before: '(no final newline)', after: 'newline appended' }); }
    if (/\/\/\s*(TODO|FIXME)\b/.test(fixed)) {
      refused.push({ rule: 'todo-fixme', reason: 'TODO/FIXME items are real pending work; deleting the comment does not do the work.' });
    }
    return { ...f, content: fixed };
  });
  // Dedupe refusal spam: one todo refusal is enough.
  const seen = new Set();
  return { fixedFiles, applied, refused: refused.filter((r) => !seen.has(r.rule) && seen.add(r.rule)) };
}

/** Analysis-only agents: honest refusal, no invented evidence. */
export function autofixRefusalOnly(agent, findings = []) {
  const reasons = {
    'research-agent': 'Coverage gaps need real sources; the agent must not invent citations or corpus text.',
    'product-strategist': 'Missing evidence/confidence cannot be manufactured; collect user/market evidence first.',
    'idea-intelligence-agent': 'A duplicate idea needs a human pivot; rewording to dodge similarity is fake novelty.',
    'performance-agent': 'Over-budget latency needs profiling the hot path; there is no mechanical source edit. Thin samples need more real measurements.',
    'debugging-agent': 'A diagnosis is not a patch; fixing needs the failing code in context, which the trace alone does not supply.',
    'release-management-agent': 'Version/changelog are derived from commits; non-conventional commits need human rewording, not invented types.',
    'software-architect': 'Import cycles/god files need a dependency-inversion or split decision by a human; no blind rewrite.',
  };
  return {
    applied: [],
    refused: [{ rule: `${agent}-no-mechanical-fix`, reason: reasons[agent] || 'No safe mechanical fix exists for this finding.' }],
    findingsCount: Array.isArray(findings) ? findings.length : 0,
  };
}

/**
 * Aggregate per-file fix proposals (directory/workspace sweeps). Proposals
 * only: fixed sources are returned for review, never written by the agent.
 * Verified only when every per-file verification passed.
 */
export function aggregateFixes(entries) {
  const applied = [];
  const refused = [];
  const fixedFiles = [];
  let allVerified = true;
  for (const e of entries) {
    for (const a of e.fix.applied || []) applied.push({ ...a, file: e.file });
    for (const r of e.fix.refused || []) refused.push({ ...r, file: e.file });
    if ((e.fix.applied || []).length && e.verification && e.verification.verified === false) allVerified = false;
    if ((e.fix.applied || []).length && e.fix.fixedSource !== undefined) {
      fixedFiles.push({ file: e.file, fixedSource: e.fix.fixedSource });
    }
  }
  // Dedupe identical refusals across files (same rule+reason), keep count.
  const seen = new Map();
  for (const r of refused) {
    const key = `${r.rule}|${r.reason}`;
    if (seen.has(key)) seen.get(key).count += 1;
    else seen.set(key, { ...r, count: 1 });
  }
  return {
    applied,
    refused: [...seen.values()],
    fixedFiles,
    filesConsidered: entries.length,
    // null when nothing was applied: "nothing to fix" is neither a
    // verified fix nor a failed one (idle agents must not claim verified).
    verification: { verified: applied.length ? allVerified : null },
    verified: applied.length ? allVerified : null,
  };
}
