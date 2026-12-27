export type DiffLineKind = 'meta' | 'hunk' | 'context' | 'add' | 'remove';

export interface UnifiedDiffLine {
  id: number;
  kind: DiffLineKind;
  text: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface SplitDiffCell {
  kind: 'empty' | 'context' | 'add' | 'remove';
  lineNo: number | null;
  text: string;
}

export interface SplitDiffRow {
  id: number;
  rowKind: 'meta' | 'hunk' | 'pair';
  headerText?: string;
  left?: SplitDiffCell;
  right?: SplitDiffCell;
}

const HUNK_HEADER_REGEX = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

/**
 * Parses a unified diff string into typed lines with accurate old/new line numbers.
 */
export function parseUnifiedDiff(diff: string): UnifiedDiffLine[] {
  if (!diff || diff.trim().length === 0) {
    return [];
  }

  const rawLines = diff.split(/\r?\n/);
  const result: UnifiedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';

    const hunkMatch = HUNK_HEADER_REGEX.exec(line);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1] ?? '0', 10);
      newLine = Number.parseInt(hunkMatch[2] ?? '0', 10);
      inHunk = true;
      result.push({
        id: i,
        kind: 'hunk',
        text: line,
        oldLineNo: null,
        newLineNo: null,
      });
      continue;
    }

    if (
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ')
    ) {
      inHunk = false;
      result.push({
        id: i,
        kind: 'meta',
        text: line,
        oldLineNo: null,
        newLineNo: null,
      });
      continue;
    }

    if (inHunk && line.startsWith('+')) {
      result.push({
        id: i,
        kind: 'add',
        text: line.slice(1),
        oldLineNo: null,
        newLineNo: newLine,
      });
      newLine += 1;
      continue;
    }

    if (inHunk && line.startsWith('-')) {
      result.push({
        id: i,
        kind: 'remove',
        text: line.slice(1),
        oldLineNo: oldLine,
        newLineNo: null,
      });
      oldLine += 1;
      continue;
    }

    if (inHunk) {
      const content = line.startsWith(' ') ? line.slice(1) : line;
      result.push({
        id: i,
        kind: 'context',
        text: content,
        oldLineNo: oldLine,
        newLineNo: newLine,
      });
      oldLine += 1;
      newLine += 1;
      continue;
    }

    result.push({
      id: i,
      kind: 'meta',
      text: line,
      oldLineNo: null,
      newLineNo: null,
    });
  }

  return result;
}

/**
 * Converts parsed unified diff lines into aligned Before/After rows for Split diff mode.
 */
export function buildSplitDiffRows(lines: readonly UnifiedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let rowId = 0;
  let pendingRemoves: UnifiedDiffLine[] = [];
  let pendingAdds: UnifiedDiffLine[] = [];

  const flushPending = () => {
    const pairCount = Math.max(pendingRemoves.length, pendingAdds.length);
    for (let j = 0; j < pairCount; j += 1) {
      const rem = pendingRemoves[j];
      const add = pendingAdds[j];
      rows.push({
        id: rowId,
        rowKind: 'pair',
        left: rem
          ? { kind: 'remove', lineNo: rem.oldLineNo, text: rem.text }
          : { kind: 'empty', lineNo: null, text: '' },
        right: add
          ? { kind: 'add', lineNo: add.newLineNo, text: add.text }
          : { kind: 'empty', lineNo: null, text: '' },
      });
      rowId += 1;
    }
    pendingRemoves = [];
    pendingAdds = [];
  };

  for (const line of lines) {
    if (line.kind === 'remove') {
      pendingRemoves.push(line);
      continue;
    }
    if (line.kind === 'add') {
      pendingAdds.push(line);
      continue;
    }

    flushPending();

    if (line.kind === 'meta' || line.kind === 'hunk') {
      rows.push({
        id: rowId,
        rowKind: line.kind,
        headerText: line.text,
      });
      rowId += 1;
      continue;
    }

    rows.push({
      id: rowId,
      rowKind: 'pair',
      left: { kind: 'context', lineNo: line.oldLineNo, text: line.text },
      right: { kind: 'context', lineNo: line.newLineNo, text: line.text },
    });
    rowId += 1;
  }

  flushPending();
  return rows;
}
