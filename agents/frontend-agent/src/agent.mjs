import fs from 'node:fs';
import path from 'node:path';
import { walkSourceFiles } from '../../_shared/cli.mjs';

import { loadManifest } from '../../_shared/validate-manifest.mjs';
import { autofixFrontendMarkup, verifyFix, aggregateFixes } from '../../_shared/autofix.mjs';
export const manifest = loadManifest(new URL('../manifest.json', import.meta.url));

const lineOf = (text, index) => text.slice(0, index).split(/\r?\n/).length;
const attr = (attrs, name) => {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{([^}]*)\\})`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};

export function auditFrontendMarkup(html, file = 'index.html') {
  const src = String(html ?? '');
  const findings = [];
  const add = (rule, severity, message, index = 0) =>
    findings.push({ file, rule, severity, message, line: lineOf(src, index) });

  if (file.endsWith('.html') && !/name=["']viewport["']/i.test(src)) {
    add('responsive-viewport', 'medium', 'Missing responsive viewport meta tag.');
  }
  for (const m of src.matchAll(/<img\b([^>]*)>/gi)) {
    if (!/\balt\s*=/.test(m[1])) {
      add('img-alt', 'high', 'Image element missing alt attribute.', m.index);
    } else if (attr(m[1], 'alt') === '' && !/role\s*=\s*["'](?:presentation|none)["']|aria-hidden/i.test(m[1])) {
      add('img-alt-empty', 'low', 'Image has empty alt without role="presentation"; confirm it is purely decorative.', m.index);
    }
  }
  if (/<html(?=[\s>])(?![^>]*\blang=)/i.test(src)) {
    add('html-lang', 'low', 'Root <html> element missing lang attribute.');
  }

  // Buttons default to type="submit" inside forms — an accidental submit.
  for (const m of src.matchAll(/<button\b([^>]*)>/gi)) {
    if (!/\btype\s*=/.test(m[1])) {
      add('button-type', 'low', 'Button missing explicit type (defaults to submit inside a form).', m.index);
    }
  }

  // Form controls need a programmatic label: <label for>, wrapping <label>,
  // aria-label or aria-labelledby. A placeholder is not a label.
  const labelledIds = new Set(
    [...src.matchAll(/<label\b[^>]*(?:\bfor|\bhtmlFor)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]),
  );
  for (const m of src.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const [, tag, attrs] = m;
    const type = (attr(attrs, 'type') || 'text').toLowerCase();
    if (tag.toLowerCase() === 'input' && ['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) continue;
    const id = attr(attrs, 'id');
    const wrapped = src.slice(0, m.index).lastIndexOf('<label') > src.slice(0, m.index).lastIndexOf('</label>');
    if (attr(attrs, 'aria-label') || attr(attrs, 'aria-labelledby') || (id && labelledIds.has(id)) || wrapped) continue;
    add('form-label', 'high', `<${tag.toLowerCase()}> has no associated label (label for / aria-label); placeholder alone is not a label.`, m.index);
  }

  // ARIA: images/icons exposed via role need a name; aria-hidden must not
  // wrap focusable elements (keyboard users can still tab into them).
  for (const m of src.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi)) {
    const [, tag, attrs] = m;
    if (/role\s*=\s*["']img["']/i.test(attrs) && !attr(attrs, 'aria-label') && !attr(attrs, 'aria-labelledby')) {
      add('aria-img-label', 'medium', `role="img" on <${tag.toLowerCase()}> without aria-label/aria-labelledby.`, m.index);
    }
    if (/aria-hidden\s*=\s*["']true["']/i.test(attrs)
      && (/^(a|button|input|select|textarea)$/i.test(tag) || /\btabIndex\s*=\s*["'{]?\s*0/.test(attrs))) {
      add('aria-hidden-focusable', 'high', `aria-hidden="true" on focusable <${tag.toLowerCase()}> hides it from assistive tech but not the keyboard.`, m.index);
    }
    if (/\bon[Cc]lick\s*=/.test(attrs) && !/^(button|a|input|select|textarea)$/i.test(tag)
      && !/\brole\s*=/.test(attrs)) {
      add('clickable-role', 'medium', `<${tag.toLowerCase()}> has a click handler but no interactive role/keyboard handling; use a <button>.`, m.index);
    }
    if (/^input$/i.test(tag) && (attr(attrs, 'type') || '').toLowerCase() === 'password'
      && !/\bautoComplete\s*=|\bautocomplete\s*=/.test(attrs)) {
      add('password-autocomplete', 'medium', 'Password field missing autocomplete (current-password/new-password); password managers and browsers cannot fill or save it correctly.', m.index);
    }
  }

  // Heading order: first heading should be h1, levels should not skip.
  const headings = [...src.matchAll(/<h([1-6])\b/gi)].map((m) => ({ level: Number(m[1]), index: m.index }));
  if (headings.length && headings[0].level !== 1) {
    add('heading-order', 'medium', `First heading is h${headings[0].level}, not h1.`, headings[0].index);
  }
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level > headings[i - 1].level + 1) {
      add('heading-order', 'medium', `Heading level skips from h${headings[i - 1].level} to h${headings[i].level}.`, headings[i].index);
    }
  }
  const h1Count = headings.filter((h) => h.level === 1).length;
  if (h1Count > 1) add('heading-multiple-h1', 'low', `Page has ${h1Count} <h1> elements; keep one primary heading.`);

  // Inline styles: reported once with the real count.
  const inlineStyles = [...src.matchAll(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*'|\{\{)/gi)];
  if (inlineStyles.length) {
    add('inline-style', 'low', `${inlineStyles.length} inline style attribute(s); prefer stylesheet/component classes.`, inlineStyles[0].index);
  }

  // Duplicate ids break label/aria references and getElementById.
  const idSeen = new Map();
  for (const m of src.matchAll(/<[a-z][\w-]*\b[^>]*\bid\s*=\s*["']([^"']+)["']/gi)) {
    if (idSeen.has(m[1])) {
      add('duplicate-id', 'high', `Duplicate id="${m[1]}" (first occurrence line ${idSeen.get(m[1])}); ids must be unique per document.`, m.index);
    } else idSeen.set(m[1], lineOf(src, m.index));
  }
  for (const m of src.matchAll(/\btabIndex\s*=\s*["'{]?\s*([1-9]\d*)/g)) {
    add('positive-tabindex', 'medium', `tabIndex=${m[1]} (>0) hijacks natural tab order; use 0 or -1 and fix DOM order instead.`, m.index);
  }

  for (const m of src.matchAll(/<a\b([^>]*)>/gi)) {
    if (/target\s*=\s*["']_blank["']/i.test(m[1]) && !/rel\s*=\s*["'][^"']*noopener/i.test(m[1])) {
      add('target-blank-rel', 'medium', 'target="_blank" link without rel="noopener".', m.index);
    }
  }

  // Dangling references (round 6 context): a label/aria attribute pointing
  // at an id that does not exist in this document labels nothing. Only
  // static string ids are judged; dynamic JSX expressions are skipped.
  const knownIds = new Set(
    [...src.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]),
  );
  for (const m of src.matchAll(/<label\b[^>]*(?:\bfor|\bhtmlFor)\s*=\s*["']([^"']+)["']/gi)) {
    if (!knownIds.has(m[1])) {
      add('label-for-missing-target', 'high', `<label for="${m[1]}"> points at an id that does not exist in this document; the control is unlabelled.`, m.index);
    }
  }
  for (const m of src.matchAll(/\baria-(labelledby|describedby|controls)\s*=\s*["']([^"']+)["']/gi)) {
    for (const ref of m[2].split(/\s+/).filter(Boolean)) {
      if (!knownIds.has(ref)) {
        add('aria-reference-missing-target', 'medium', `aria-${m[1]}="${ref}" points at an id that does not exist in this document.`, m.index);
      }
    }
  }
  if (/<form\b/i.test(src) && !/type\s*=\s*["']submit["']/i.test(src)) add('form-no-submit', 'medium', 'Form has no submit button; keyboard/Enter submission and assistive tech cannot submit it reliably.');
  for (const m of src.matchAll(/<input\b([^>]*)>/gi)) { const nm = (attr(m[1], 'name') || attr(m[1], 'id') || '').toLowerCase(); const tp = (attr(m[1], 'type') || 'text').toLowerCase(); if (/email/.test(nm) && tp !== 'email') add('email-input-type', 'low', 'Email field is not type="email"; browsers cannot validate/autofill it or show the email keyboard.', m.index); }
  for (const m of src.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) { const inner = m[2].replace(/<[^>]+>/g, '').trim(); if (!inner && !attr(m[1], 'aria-label')) add('link-no-text', 'high', 'Link has no text or aria-label; screen readers announce only the URL.', m.index); }
  for (const m of src.matchAll(/<iframe\b([^>]*)>/gi)) { if (!/\bsandbox\s*=/.test(m[1])) add('iframe-no-sandbox', 'medium', 'iframe without sandbox attribute; embedded content gets full privileges. Add sandbox with the minimum tokens.', m.index); }
  for (const m of src.matchAll(/<(input|select|textarea|button)\b([^>]*)>/gi)) { if (/\bautofocus\b/i.test(m[2])) add('autofocus', 'low', 'autofocus hijacks focus/scroll on load and disorients keyboard/screen-reader users.', m.index); }
  return findings;
}

export async function runAgent(input = {}) {
  if (input.html) {
    const findings = auditFrontendMarkup(input.html, input.file || 'inline.html');
    const result = { status: 'completed', findingsCount: findings.length, findings };
    if (input.fix) {
      const fix = autofixFrontendMarkup(input.html, input.file || 'inline.html');
      result.fix = { ...fix, verification: verifyFix(findings, auditFrontendMarkup(fix.fixedSource, input.file || 'inline.html'), fix.applied) };
    }
    return result;
  }
  const targetDir = path.resolve(input.targetDir || process.cwd());
  const findings = [];
  const entries = [];
  for (const full of walkSourceFiles(targetDir, /\.(html|tsx|jsx)$/)) {
    const rel = path.relative(targetDir, full);
    const content = fs.readFileSync(full, 'utf8');
    const fileFindings = auditFrontendMarkup(content, rel);
    findings.push(...fileFindings);
    if (input.fix && fileFindings.length) {
      const fix = autofixFrontendMarkup(content, rel);
      entries.push({ file: rel, fix, verification: verifyFix(fileFindings, auditFrontendMarkup(fix.fixedSource, rel), fix.applied) });
    }
  }
  const result = { status: 'completed', findingsCount: findings.length, findings };
  if (input.fix) result.fix = aggregateFixes(entries);
  return result;
}
