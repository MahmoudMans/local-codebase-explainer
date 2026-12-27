import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { CodeSymbol } from '@/types';
import type {
  CodeSelectionAction,
  CodeSelectionRequest,
  ExtractedSelection,
} from './types';

function compareSymbolSpecificity(a: CodeSymbol, b: CodeSymbol): number {
  const spanA = a.endLine - a.startLine;
  const spanB = b.endLine - b.startLine;
  if (spanA !== spanB) {
    return spanA - spanB;
  }
  const hasParentA = a.parentSymbolId ? 1 : 0;
  const hasParentB = b.parentSymbolId ? 1 : 0;
  if (hasParentA !== hasParentB) {
    return hasParentB - hasParentA;
  }
  return b.startLine - a.startLine;
}

/**
 * Finds the innermost AST symbol enclosing or overlapping the given 1-based line range.
 * Prefers full containment over partial overlap, then smallest line span.
 */
export function findEnclosingSymbol(
  symbols: readonly CodeSymbol[],
  startLine: number,
  endLine: number,
): CodeSymbol | undefined {
  if (symbols.length === 0) {
    return undefined;
  }

  const normalizedStart = Math.min(startLine, endLine);
  const normalizedEnd = Math.max(startLine, endLine);

  const containing = symbols.filter(
    (sym) => sym.startLine <= normalizedStart && sym.endLine >= normalizedEnd,
  );
  if (containing.length > 0) {
    return [...containing].sort(compareSymbolSpecificity)[0];
  }

  const overlapping = symbols.filter(
    (sym) => sym.startLine <= normalizedEnd && sym.endLine >= normalizedStart,
  );
  if (overlapping.length > 0) {
    return [...overlapping].sort(compareSymbolSpecificity)[0];
  }

  return undefined;
}

/**
 * Extracts exact 1-based startLine / endLine bounds and text from a CodeMirror EditorState.
 */
export function extractSelectionRange(state: EditorState): ExtractedSelection | null {
  const { from, to } = state.selection.main;
  if (from === to) {
    return null;
  }

  const startPos = Math.min(from, to);
  const endPos = Math.max(from, to);
  const startLine = state.doc.lineAt(startPos).number;
  const endLine = state.doc.lineAt(endPos).number;
  const selectedText = state.doc.sliceString(startPos, endPos);

  return {
    from: startPos,
    to: endPos,
    startLine,
    endLine,
    selectedText,
  };
}

/**
 * Reads the active selection from CodeMirror state, falling back to mapping an active
 * DOM selection inside the editor host (useful in browser edge cases and jsdom).
 */
export function extractSelectionFromView(view: EditorView): ExtractedSelection | null {
  const stateSelection = extractSelectionRange(view.state);
  if (stateSelection) {
    return stateSelection;
  }

  const domSelection = window.getSelection();
  if (!domSelection || domSelection.isCollapsed || domSelection.rangeCount === 0) {
    return null;
  }

  const range = domSelection.getRangeAt(0);
  if (!view.contentDOM.contains(range.commonAncestorContainer)) {
    return null;
  }

  try {
    const posA = view.posAtDOM(range.startContainer, range.startOffset);
    const posB = view.posAtDOM(range.endContainer, range.endOffset);
    const from = Math.min(posA, posB);
    const to = Math.max(posA, posB);
    if (from === to) {
      return null;
    }

    return {
      from,
      to,
      startLine: view.state.doc.lineAt(from).number,
      endLine: view.state.doc.lineAt(to).number,
      selectedText: view.state.doc.sliceString(from, to),
    };
  } catch {
    return null;
  }
}

export function getSelectionRequestPayload(
  action: CodeSelectionAction,
  filePath: string,
  selection: Pick<ExtractedSelection, 'startLine' | 'endLine' | 'selectedText'>,
  symbols: readonly CodeSymbol[],
): CodeSelectionRequest {
  const enclosingSymbol = findEnclosingSymbol(
    symbols,
    selection.startLine,
    selection.endLine,
  );
  if (enclosingSymbol) {
    return {
      action,
      filePath,
      startLine: selection.startLine,
      endLine: selection.endLine,
      selectedText: selection.selectedText,
      enclosingSymbol,
    };
  }
  return {
    action,
    filePath,
    startLine: selection.startLine,
    endLine: selection.endLine,
    selectedText: selection.selectedText,
  };
}
