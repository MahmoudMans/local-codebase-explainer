export type GitDiffChangeType = 'added' | 'modified' | 'deleted' | 'renamed';

export interface DiffLineSpan {
  startLine: number;
  endLine: number;
}

export interface ParsedAddedLine {
  lineNumber: number;
  oldAnchorLine: number;
  text: string;
}

export interface ParsedRemovedLine {
  lineNumber: number;
  text: string;
}

export interface ParsedGitDiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  headerContext: string;
  addedLines: ParsedAddedLine[];
  removedLines: ParsedRemovedLine[];
}

export interface ParsedGitDiffFile {
  path: string;
  oldPath: string;
  newPath: string;
  changeType: GitDiffChangeType;
  isBinary: boolean;
  linesAdded: number;
  linesRemoved: number;
  newLineSpans: DiffLineSpan[];
  oldLineSpans: DiffLineSpan[];
  hunks: ParsedGitDiffHunk[];
  addedLineTexts: string[];
  removedLineTexts: string[];
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(?: ?(.*))?$/;

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .replace(/\\t/g, '\t');
  }
  return trimmed;
}

function normalizeGitPath(raw: string, stripSidePrefix: boolean): string {
  let cleaned = unquoteGitPath(raw);
  // Strip optional tab-separated timestamp on plain unified diff headers.
  const tabIdx = cleaned.indexOf('\t');
  if (tabIdx !== -1) {
    cleaned = cleaned.slice(0, tabIdx).trim();
  }
  cleaned = cleaned.replaceAll('\\', '/');
  if (cleaned === '/dev/null') {
    return cleaned;
  }
  if (stripSidePrefix && (cleaned.startsWith('a/') || cleaned.startsWith('b/'))) {
    cleaned = cleaned.slice(2);
  }
  cleaned = cleaned.replace(/^(?:\.\/)+/, '').replace(/\/+/g, '/');
  return cleaned;
}

function parseDiffGitHeader(line: string): { oldPath: string; newPath: string } | null {
  const rest = line.slice('diff --git '.length).trim();
  if (!rest) return null;

  // Handle quoted paths: "a/foo bar.ts" "b/foo bar.ts"
  if (rest.startsWith('"')) {
    const tokens: string[] = [];
    let cursor = 0;
    while (cursor < rest.length && tokens.length < 2) {
      while (cursor < rest.length && rest[cursor] === ' ') cursor += 1;
      if (rest[cursor] === '"') {
        let end = cursor + 1;
        while (end < rest.length) {
          if (rest[end] === '\\') {
            end += 2;
            continue;
          }
          if (rest[end] === '"') {
            break;
          }
          end += 1;
        }
        tokens.push(rest.slice(cursor, Math.min(end + 1, rest.length)));
        cursor = end + 1;
      } else {
        const nextSpace = rest.indexOf(' ', cursor);
        if (nextSpace === -1) {
          tokens.push(rest.slice(cursor));
          cursor = rest.length;
        } else {
          tokens.push(rest.slice(cursor, nextSpace));
          cursor = nextSpace + 1;
        }
      }
    }
    if (tokens.length === 2 && tokens[0] && tokens[1]) {
      return {
        oldPath: normalizeGitPath(tokens[0], true),
        newPath: normalizeGitPath(tokens[1], true),
      };
    }
  }

  // Standard unquoted header: a/... b/...
  const splitMatch = /^a\/(.+?)\s+b\/(.+)$/.exec(rest);
  if (splitMatch && splitMatch[1] && splitMatch[2]) {
    return {
      oldPath: normalizeGitPath(splitMatch[1], false),
      newPath: normalizeGitPath(splitMatch[2], false),
    };
  }

  const parts = rest.split(/\s+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return {
      oldPath: normalizeGitPath(parts[0], true),
      newPath: normalizeGitPath(parts[1], true),
    };
  }

  return null;
}

function mergeLineNumbersToSpans(lineNumbers: number[]): DiffLineSpan[] {
  if (lineNumbers.length === 0) return [];
  const sorted = Array.from(new Set(lineNumbers)).sort((a, b) => a - b);
  const first = sorted[0];
  if (first === undefined) return [];

  const spans: DiffLineSpan[] = [];
  let start = first;
  let end = first;

  for (let i = 1; i < sorted.length; i += 1) {
    const value = sorted[i];
    if (value === undefined) continue;
    if (value <= end + 1) {
      end = value;
    } else {
      spans.push({ startLine: start, endLine: end });
      start = value;
      end = value;
    }
  }
  spans.push({ startLine: start, endLine: end });
  return spans;
}

interface MutableFileDraft {
  oldPath: string;
  newPath: string;
  explicitChangeType: GitDiffChangeType | null;
  isBinary: boolean;
  hunks: ParsedGitDiffHunk[];
}

function finalizeDraft(draft: MutableFileDraft): ParsedGitDiffFile | null {
  const oldIsNull = !draft.oldPath || draft.oldPath === '/dev/null';
  const newIsNull = !draft.newPath || draft.newPath === '/dev/null';

  if (oldIsNull && newIsNull) {
    return null;
  }

  let changeType: GitDiffChangeType;
  if (draft.explicitChangeType) {
    changeType = draft.explicitChangeType;
  } else if (oldIsNull) {
    changeType = 'added';
  } else if (newIsNull) {
    changeType = 'deleted';
  } else if (draft.oldPath !== draft.newPath) {
    changeType = 'renamed';
  } else {
    changeType = 'modified';
  }

  const canonicalPath =
    changeType === 'deleted'
      ? draft.oldPath
      : newIsNull
        ? draft.oldPath
        : draft.newPath;

  if (!canonicalPath || canonicalPath === '/dev/null') {
    return null;
  }

  const oldPath = oldIsNull ? canonicalPath : draft.oldPath;
  const newPath = newIsNull ? canonicalPath : draft.newPath;

  const addedNums: number[] = [];
  const removedNums: number[] = [];
  const addedLineTexts: string[] = [];
  const removedLineTexts: string[] = [];

  for (const hunk of draft.hunks) {
    for (const added of hunk.addedLines) {
      addedNums.push(added.lineNumber);
      addedLineTexts.push(added.text);
    }
    for (const removed of hunk.removedLines) {
      removedNums.push(removed.lineNumber);
      removedLineTexts.push(removed.text);
    }
  }

  return {
    path: canonicalPath,
    oldPath,
    newPath,
    changeType,
    isBinary: draft.isBinary,
    linesAdded: addedLineTexts.length,
    linesRemoved: removedLineTexts.length,
    newLineSpans: mergeLineNumbersToSpans(addedNums),
    oldLineSpans: mergeLineNumbersToSpans(removedNums),
    hunks: draft.hunks,
    addedLineTexts,
    removedLineTexts,
  };
}

/**
 * Parses standard local `git diff` / unified diff patches strictly offline.
 * Handles multi-file diffs, added/deleted/renamed files, binary notices, CRLF,
 * quoted paths, and plain unified diffs without `diff --git` headers.
 */
export function parseUnifiedGitDiff(rawDiff: string): ParsedGitDiffFile[] {
  if (!rawDiff || !rawDiff.trim()) {
    return [];
  }

  const normalized = rawDiff.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const drafts: MutableFileDraft[] = [];
  let current: MutableFileDraft | null = null;
  let activeHunk: ParsedGitDiffHunk | null = null;
  let oldCursor = 0;
  let newCursor = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  const flushCurrent = () => {
    if (current) {
      drafts.push(current);
      current = null;
    }
    activeHunk = null;
    oldRemaining = 0;
    newRemaining = 0;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    if (line.startsWith('diff --git ')) {
      flushCurrent();
      const parsedHeader = parseDiffGitHeader(line);
      current = {
        oldPath: parsedHeader?.oldPath ?? '',
        newPath: parsedHeader?.newPath ?? '',
        explicitChangeType: null,
        isBinary: false,
        hunks: [],
      };
      continue;
    }

    // Handle active hunk body lines while expected line counts remain (or while prefix matches).
    if (activeHunk && (oldRemaining > 0 || newRemaining > 0)) {
      if (line.startsWith('\\')) {
        // "\ No newline at end of file" marker
        continue;
      }
      if (line.startsWith('+') && newRemaining > 0) {
        activeHunk.addedLines.push({
          lineNumber: newCursor,
          oldAnchorLine: oldCursor,
          text: line.slice(1),
        });
        newCursor += 1;
        newRemaining -= 1;
        continue;
      }
      if (line.startsWith('-') && oldRemaining > 0) {
        activeHunk.removedLines.push({
          lineNumber: oldCursor,
          text: line.slice(1),
        });
        oldCursor += 1;
        oldRemaining -= 1;
        continue;
      }
      if (line.startsWith(' ')) {
        oldCursor += 1;
        newCursor += 1;
        if (oldRemaining > 0) oldRemaining -= 1;
        if (newRemaining > 0) newRemaining -= 1;
        continue;
      }
      // Blank line inside a hunk counts as an empty context line when counts remain.
      if (line === '' && oldRemaining > 0 && newRemaining > 0) {
        oldCursor += 1;
        newCursor += 1;
        oldRemaining -= 1;
        newRemaining -= 1;
        continue;
      }
      // Any unexpected prefix exits the current hunk cleanly.
      activeHunk = null;
    }

    // Plain unified diff without a preceding `diff --git` header.
    if (line.startsWith('--- ')) {
      const nextLine = lines[i + 1] ?? '';
      if (!current || (current.hunks.length > 0 && nextLine.startsWith('+++ '))) {
        flushCurrent();
        current = {
          oldPath: '',
          newPath: '',
          explicitChangeType: null,
          isBinary: false,
          hunks: [],
        };
      }
      current.oldPath = normalizeGitPath(line.slice(4), true);
      continue;
    }

    if (!current) {
      continue;
    }

    if (line.startsWith('+++ ')) {
      current.newPath = normalizeGitPath(line.slice(4), true);
      continue;
    }

    if (line.startsWith('new file mode')) {
      current.explicitChangeType = 'added';
      continue;
    }

    if (line.startsWith('deleted file mode')) {
      current.explicitChangeType = 'deleted';
      continue;
    }

    if (line.startsWith('rename from ')) {
      current.oldPath = normalizeGitPath(line.slice('rename from '.length), false);
      current.explicitChangeType = 'renamed';
      continue;
    }

    if (line.startsWith('rename to ')) {
      current.newPath = normalizeGitPath(line.slice('rename to '.length), false);
      current.explicitChangeType = 'renamed';
      continue;
    }

    if (line.startsWith('copy from ')) {
      current.oldPath = normalizeGitPath(line.slice('copy from '.length), false);
      current.explicitChangeType = 'added';
      continue;
    }

    if (line.startsWith('copy to ')) {
      current.newPath = normalizeGitPath(line.slice('copy to '.length), false);
      current.explicitChangeType = 'added';
      continue;
    }

    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      current.isBinary = true;
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch && hunkMatch[1] && hunkMatch[3]) {
      const oldStart = Number.parseInt(hunkMatch[1], 10);
      const oldCount = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      const newStart = Number.parseInt(hunkMatch[3], 10);
      const newCount = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;
      const headerContext = (hunkMatch[5] ?? '').trim();

      activeHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        headerContext,
        addedLines: [],
        removedLines: [],
      };
      current.hunks.push(activeHunk);
      oldCursor = oldStart;
      newCursor = newStart;
      oldRemaining = oldCount;
      newRemaining = newCount;
    }
  }

  flushCurrent();

  const results: ParsedGitDiffFile[] = [];
  for (const draft of drafts) {
    const finalized = finalizeDraft(draft);
    if (finalized) {
      results.push(finalized);
    }
  }

  return results;
}
