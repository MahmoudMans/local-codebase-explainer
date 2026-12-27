import type { CitationStatus, CodeSymbol } from '@/types';

export type CodeSelectionAction =
  | 'explain_line_by_line'
  | 'find_callers'
  | 'spot_edge_cases'
  | 'check_security'
  | 'draft_refactor_patch';

export interface CodeSelectionRequest {
  action: CodeSelectionAction;
  filePath: string;
  startLine: number;
  endLine: number;
  selectedText: string;
  enclosingSymbol?: CodeSymbol;
}

export interface HighlightedLineRange {
  filePath: string;
  startLine: number;
  endLine: number;
  status?: CitationStatus;
  label?: string;
}

export interface CodeSelectionMenuOption {
  action: CodeSelectionAction;
  label: string;
  description: string;
}

export const CODE_SELECTION_ACTIONS: readonly CodeSelectionMenuOption[] = [
  {
    action: 'explain_line_by_line',
    label: 'Explain line-by-line',
    description: 'Walk through the selected code line by line',
  },
  {
    action: 'find_callers',
    label: 'Find all callers',
    description: 'Locate cross-file references and entry points',
  },
  {
    action: 'spot_edge_cases',
    label: 'Spot edge cases',
    description: 'Check boundary inputs, nulls, and failure paths',
  },
  {
    action: 'check_security',
    label: 'Check security assumptions',
    description: 'Review trust boundaries, validation, and sinks',
  },
  {
    action: 'draft_refactor_patch',
    label: 'Draft simpler refactor patch',
    description: 'Preview a read-only unified diff suggestion',
  },
];

export interface ExtractedSelection {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  selectedText: string;
}
