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
    if (ignoreTrivial && TRIVIAL_LINES.has(compact)) {
      continue;
    }
    normalized.push({ line: i + 1, text: compact });
  }
  return normalized;
}

function collectFiles(rootDir, extensions, ignoreDirs) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) walk(full);
      } else if (entry.isFile() && extensions.has(extname(entry.name))) {
        found.push(full);
      }
    }
  };
  walk(rootDir);
  return found.sort();
}

/**
 * Scan a directory tree for duplicated normalized code blocks.
 * Read-only: reports groups, never deletes or edits anything.
 * Returns [{ hash, lineCount, occurrences: [{ file, startLine, endLine }] }]
 * with file paths relative to rootDir, sorted for stable output.
 */
export function scanForDuplicateCode(rootDir, options = {}) {
  const minLines = Math.max(2, options.minLines ?? 6);
  const extensions = options.extensions
    ? new Set(options.extensions)
    : DEFAULT_EXTENSIONS;
  const ignoreDirs = options.ignoreDirs
    ? new Set(options.ignoreDirs)
    : DEFAULT_IGNORE_DIRS;
  const windows = new Map();

  for (const full of collectFiles(rootDir, extensions, ignoreDirs)) {
    const normalized = normalizeCodeLines(readFileSync(full, 'utf8'), options);
    const file = relative(rootDir, full);
    for (let start = 0; start + minLines <= normalized.length; start += 1) {
      const slice = normalized.slice(start, start + minLines);
      const hash = sha256(slice.map((l) => l.text).join('\n'));
      const occurrence = {
        file,
        startLine: slice[0].line,
        endLine: slice[slice.length - 1].line,
        startIndex: start,
      };
      const group = windows.get(hash) ?? { hash, lineCount: minLines, occurrences: [] };
      // Skip a window that overlaps the previous one in the same file:
      // it is the same duplicated block shifted by one line, not a
      // second copy.
      const overlapsPrevious = group.occurrences.some(
        (o) => o.file === file && occurrence.startLine <= o.endLine,
      );
      if (!overlapsPrevious) group.occurrences.push(occurrence);
      windows.set(hash, group);
    }
  }

  const groups = [...windows.values()].filter(
    (group) => group.occurrences.length >= 2,
  );
  // A duplicated block longer than minLines also matches at every
  // shifted window. Drop a group when another group covers the same
  // files one normalized line earlier: it is the same block, and the
  // earliest window already reports it.
  const maximal = groups.filter(
    (group) =>
      !groups.some(
        (other) =>
          other !== group &&
          group.occurrences.every((o) =>
            other.occurrences.some(
              (p) => p.file === o.file && p.startIndex === o.startIndex - 1,
            ),
          ),
      ),
  );
  for (const group of maximal) {
    for (const occurrence of group.occurrences) delete occurrence.startIndex;
  }
  return maximal.sort((a, b) => a.hash.localeCompare(b.hash));
}

/**
 * Turn duplicate groups into a removal plan. The first occurrence is
 * kept as canonical; the rest are candidates only. Removal always
 * needs human review because identical text can be intentional
 * (for example generated code or separate agent entrypoints).
 */
export function planSafeRemoval(groups) {
  return groups.map((group) => ({
    hash: group.hash,
    lineCount: group.lineCount,
    keep: group.occurrences[0],
    removeCandidates: group.occurrences.slice(1),
    action: 'manual-review',
    note: 'Verify each candidate is truly redundant before deleting; this planner never deletes files.',
  }));
}
