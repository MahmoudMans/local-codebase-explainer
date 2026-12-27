import { useCallback, useEffect, useState } from 'react';
import { FileCode2 } from 'lucide-react';
import { SymbolOutline } from '@/components/outline';
import type {
  CodeSymbol,
  FindReferencesOutput,
  IndexedFile,
  PreScanFinding,
} from '@/types';
import { CodeReader } from './CodeReader';
import type { CodeSelectionRequest, HighlightedLineRange } from './types';

export interface CodeWorkspaceProps {
  filePath: string | null;
  content: string | null;
  fileMeta?: IndexedFile;
  symbols?: readonly CodeSymbol[];
  findings?: readonly PreScanFinding[];
  isCircularMember?: boolean;
  highlightedRange?: HighlightedLineRange | null;
  scrollToLine?: number | null;
  theme?: 'dark' | 'light';
  defaultOutlineOpen?: boolean;
  outlineOpen?: boolean;
  onOutlineOpenChange?: (open: boolean) => void;
  callerResults?: Record<string, FindReferencesOutput | undefined>;
  loadingCallersFor?: string | null;
  callerErrors?: Record<string, string | undefined>;
  onFindCallers?: (symbol: CodeSymbol) => void;
  onJumpToCaller?: (filePath: string, line: number) => void;
  onResyncFolder?: () => void;
  onShowImpactRadius?: (filePath: string) => void;
  onSelectionAction?: (request: CodeSelectionRequest) => void;
}

const EMPTY_SYMBOLS: readonly CodeSymbol[] = [];
const EMPTY_FINDINGS: readonly PreScanFinding[] = [];

export function CodeWorkspace({
  filePath,
  content,
  fileMeta,
  symbols = EMPTY_SYMBOLS,
  findings = EMPTY_FINDINGS,
  isCircularMember = false,
  highlightedRange = null,
  scrollToLine = null,
  theme = 'dark',
  defaultOutlineOpen = true,
  outlineOpen: controlledOutlineOpen,
  onOutlineOpenChange,
  callerResults,
  loadingCallersFor = null,
  callerErrors,
  onFindCallers,
  onJumpToCaller,
  onResyncFolder,
  onShowImpactRadius,
  onSelectionAction,
}: CodeWorkspaceProps) {
  const [internalOutlineOpen, setInternalOutlineOpen] = useState(defaultOutlineOpen);
  const [localJump, setLocalJump] = useState<{
    filePath: string;
    startLine: number;
    endLine: number;
    seq: number;
  } | null>(null);

  // Clear any prior Outline jump whenever navigation props update (including same-file citation/caller jumps).
  useEffect(() => {
    setLocalJump(null);
  }, [filePath, highlightedRange, scrollToLine]);

  const isOutlineOpen = controlledOutlineOpen ?? internalOutlineOpen;

  const setOutlineOpen = useCallback(
    (next: boolean) => {
      if (controlledOutlineOpen === undefined) {
        setInternalOutlineOpen(next);
      }
      onOutlineOpenChange?.(next);
    },
    [controlledOutlineOpen, onOutlineOpenChange],
  );

  const handleToggleOutline = useCallback(() => {
    setOutlineOpen(!isOutlineOpen);
  }, [isOutlineOpen, setOutlineOpen]);

  const handleJumpToSymbol = useCallback(
    (startLine: number, endLine: number) => {
      if (!filePath) {
        return;
      }
      setLocalJump((prev) => ({
        filePath,
        startLine,
        endLine,
        seq: (prev?.seq ?? 0) + 1,
      }));
    },
    [filePath],
  );

  if (!filePath || content === null) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto bg-bg-canvas px-6 text-center text-ink-secondary">
        <FileCode2 className="h-8 w-8 opacity-60" aria-hidden="true" />
        <p className="text-sm font-medium text-ink-primary">
          Select a file to inspect
        </p>
        <p className="max-w-sm text-xs text-ink-secondary">
          Open a file from the tree or click a verified citation badge to inspect read-only
          source code, pre-scan gutter markers, and symbol outlines.
        </p>
      </div>
    );
  }

  const activeLocalJump =
    localJump && localJump.filePath === filePath ? localJump : null;
  const activeHighlightedRange =
    highlightedRange && highlightedRange.filePath === filePath ? highlightedRange : null;
  const effectiveHighlight: HighlightedLineRange | null = activeHighlightedRange
    ? activeHighlightedRange
    : activeLocalJump
      ? {
          filePath,
          startLine: activeLocalJump.startLine,
          endLine: activeLocalJump.endLine,
          status: 'unverified',
        }
      : null;
  const effectiveScrollLine = activeHighlightedRange
    ? (scrollToLine ?? activeHighlightedRange.startLine)
    : (activeLocalJump?.startLine ?? scrollToLine);

  return (
    <div className="@container h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden bg-bg-canvas">
      <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden @lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <CodeReader
            filePath={filePath}
            content={content}
            fileMeta={fileMeta}
            symbols={symbols}
            findings={findings}
            isCircularMember={isCircularMember}
            highlightedRange={effectiveHighlight}
            scrollToLine={effectiveScrollLine}
            scrollRequestKey={activeLocalJump?.seq ?? 0}
            theme={theme}
            outlineOpen={isOutlineOpen}
            onResyncFolder={onResyncFolder}
            onToggleOutline={handleToggleOutline}
            onShowImpactRadius={onShowImpactRadius}
            onSelectionAction={onSelectionAction}
          />
        </div>

        {isOutlineOpen && (
          <div className="h-44 max-h-[40%] w-full shrink-0 overflow-hidden border-t border-border-subtle @lg:h-full @lg:max-h-none @lg:w-56 @lg:border-t-0 @2xl:w-64">
            <SymbolOutline
              filePath={filePath}
              symbols={symbols}
              callerResults={callerResults}
              loadingCallersFor={loadingCallersFor}
              callerErrors={callerErrors}
              onJumpToLine={handleJumpToSymbol}
              onFindCallers={onFindCallers}
              onJumpToCaller={onJumpToCaller}
              onShowImpactRadius={onShowImpactRadius}
              onClose={() => setOutlineOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
