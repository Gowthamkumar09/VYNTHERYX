import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const DEFAULT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const DEFAULT_IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'test', 'tests', '__tests__']);
const TRIVIAL_LINES = new Set(['{', '}', '(', ')', ');', '];', '},', ']);']);

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function normalizeCodeLines(source, options = {}) {
  const ignoreTrivial = options.ignoreTrivial !== false;
  const rawLines = String(source ?? '').split(/\r?\n/);
  const normalized = [];
  let inBlockComment = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    let line = rawLines[i];
    let cleaned = '';
    let idx = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;

    while (idx < line.length) {
      const ch = line[idx];
      const next = line[idx + 1] ?? '';

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          idx += 2;
        } else {
          idx += 1;
        }
        continue;
      }

      if (!inSingle && !inDouble && !inTemplate) {
        if (ch === '/' && next === '/') {
          break;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          idx += 2;
          continue;
        }
      }

      if (ch === '\\' && (inSingle || inDouble || inTemplate)) {
        cleaned += ch + next;
        idx += 2;
        continue;
      }

      if (ch === "'" && !inDouble && !inTemplate) {
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle && !inTemplate) {
        inDouble = !inDouble;
      } else if (ch === '`' && !inSingle && !inDouble) {
        inTemplate = !inTemplate;
      }

      cleaned += ch;
      idx += 1;
    }

    const compact = cleaned.trim().replace(/\s+/g, ' ');
    if (!compact) {
      continue;
    }
    if (ignoreTrivial && TRIVIAL_LINES.has