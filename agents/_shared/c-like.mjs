/**
 * Structural (tokenizer-level) analysis for C-like languages (C, C++, Java).
 *
 * This is NOT a full AST parser — no such parser is available dependency-free
 * for these languages, and claiming otherwise would be fake. What it does
 * give over line regexes:
 *  - a real state-machine lexer that blanks string/char literal contents and
 *    comments (preserving line numbers), so `strcpy(` inside a comment or
 *    string is no longer a false positive;
 *  - brace matching, so empty catch/function bodies and per-function
 *    alloc/free (or new/delete) pairing are judged on actual block structure
 *    instead of whole-file counts.
 */

export function stripCLike(src, { strings = true } = {}) {
  const text = String(src ?? '');
  const out = [];
  let i = 0;
  let state = 'code'; // code | line-comment | block-comment | string | char
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1] || '';
    if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line-comment'; out.push('  '); i += 2; continue; }
      if (c === '/' && next === '*') { state = 'block-comment'; out.push('  '); i += 2; continue; }
      if (c === '"' && strings) { state = 'string'; out.push('"'); i += 1; continue; }
      if (c === "'" && strings) { state = 'char'; out.push("'"); i += 1; continue; }
      out.push(c); i += 1; continue;
    }
    if (state === 'line-comment') {
      if (c === '\n') { state = 'code'; out.push('\n'); } else out.push(' ');
      i += 1; continue;
    }
    if (state === 'block-comment') {
      if (c === '*' && next === '/') { state = 'code'; out.push('  '); i += 2; continue; }
      out.push(c === '\n' ? '\n' : ' '); i += 1; continue;
    }
    // string | char literal
    const quote = state === 'string' ? '"' : "'";
    if (c === '\\') { out.push('  '); i += 2; continue; }
    if (c === quote) { state = 'code'; out.push(quote); i += 1; continue; }
    if (c === '\n') { state = 'code'; out.push('\n'); i += 1; continue; } // unterminated literal
    out.push(' '); i += 1;
  }
  return out.join('');
}

export function lineOf(src, index) {
  return src.slice(0, index).split(/\r?\n/).length;
}

/** Index of the `}` matching the `{` at openIndex in stripped code, or -1. */
export function matchBrace(stripped, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < stripped.length; i++) {
    if (stripped[i] === '{') depth += 1;
    else if (stripped[i] === '}') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

/**
 * Rough function/method body extraction on stripped code: an identifier
 * followed by a parenthesised parameter list and a `{` body, excluding
 * control keywords. Returns [{ name, start, bodyStart, bodyEnd, line }].
 */
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'else', 'do']);
export function extractFunctions(stripped) {
  const functions = [];
  const re = /\b([A-Za-z_~]\w*)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{/g;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    if (CONTROL.has(m[1])) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBrace(stripped, open);
    if (close === -1) continue;
    functions.push({
      name: m[1],
      start: m.index,
      bodyStart: open,
      bodyEnd: close,
      line: lineOf(stripped, m.index),
      body: stripped.slice(open + 1, close),
    });
  }
  return functions;
}

/** Empty blocks following a keyword, e.g. `catch (...) {}` spanning lines. */
export function findEmptyKeywordBlocks(stripped, keyword) {
  const hits = [];
  const re = new RegExp(`\\b${keyword}\\s*\\([^()]*\\)\\s*\\{`, 'g');
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(stripped, open);
    if (close !== -1 && stripped.slice(open + 1, close).trim() === '') {
      hits.push({ index: m.index, line: lineOf(stripped, m.index) });
    }
  }
  return hits;
}
