import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Lock } from 'lucide-react';
import { pushToast } from '@/components/toast';
import {
  buildSplitDiffRows,
  parseUnifiedDiff,
  type SplitDiffCell,
} from './patchDiffUtils';

export interface ReadOnlyPatchViewerProps {
  diff: string;
  title?: string;
  defaultMode?: 'unified' | 'split';
  className?: string;
}

function getSplitCellClass(cell: SplitDiffCell | undefined): string {
  if (!cell || cell.kind === 'empty') {
    return 'bg-bg-elevated/40 text-ink-secondary/40';
  }
  if (cell.kind === 'add') {
    return 'bg-status-verified/10 text-status-verified';
  }
  if (cell.kind === 'remove') {
    return 'bg-status-critical/10 text-status-critical';
  }
  return 'text-ink-primary';
}

export function ReadOnlyPatchViewer({
  diff,
  title,
  defaultMode = 'unified',
  className = '',
}: ReadOnlyPatchViewerProps) {
  const [viewMode, setViewMode] = useState<'unified' | 'split'>(defaultMode);
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  const unifiedLines = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const splitRows = useMemo(
    () => (viewMode === 'split' ? buildSplitDiffRows(unifiedLines) : []),
    [unifiedLines, viewMode],
  );

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(diff);
      }
      setCopied(true);
      pushToast({ title: 'Patch copied to clipboard', tone: 'success' });
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className={`overflow-hidden rounded border border-border-subtle bg-bg-canvas ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-elevated px-2.5 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {title && (
            <span className="truncate font-mono text-[11px] font-medium text-ink-primary">
              {title}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Read-only preview — never modifies files on disk</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Diff view mode"
            className="inline-flex overflow-hidden rounded border border-border-subtle bg-bg-surface"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'unified'}
              onClick={() => setViewMode('unified')}
              className={`cursor-pointer px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-accent ${
                viewMode === 'unified'
                  ? 'bg-accent/15 text-accent'
                  : 'text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
              }`}
            >
              Unified
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'split'}
              onClick={() => setViewMode('split')}
              className={`cursor-pointer border-l border-border-subtle px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-accent ${
                viewMode === 'split'
                  ? 'bg-accent/15 text-accent'
                  : 'text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
              }`}
            >
              Split
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void handleCopy();
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 shrink-0 text-status-verified" aria-hidden="true" />
                <span className="text-status-verified">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 shrink-0 text-ink-secondary" aria-hidden="true" />
                <span>Copy Patch</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto font-mono text-[11px] leading-5">
        {unifiedLines.length === 0 ? (
          <div className="px-3 py-2 text-ink-secondary">No diff preview available.</div>
        ) : viewMode === 'unified' ? (
          <table className="w-full border-collapse">
            <tbody>
              {unifiedLines.map((line) => {
                if (line.kind === 'hunk') {
                  return (
                    <tr key={line.id} className="bg-accent/10 text-accent">
                      <td
                        colSpan={3}
                        className="whitespace-pre px-2.5 py-0.5 font-medium tabular-nums"
                      >
                        {line.text}
                      </td>
                    </tr>
                  );
                }

                if (line.kind === 'meta') {
                  return (
                    <tr key={line.id} className="bg-bg-surface text-ink-secondary">
                      <td colSpan={3} className="whitespace-pre px-2.5 py-0.5 font-medium">
                        {line.text}
                      </td>
                    </tr>
                  );
                }

                const rowStyle =
                  line.kind === 'add'
                    ? 'bg-status-verified/10 text-status-verified'
                    : line.kind === 'remove'
                      ? 'bg-status-critical/10 text-status-critical'
                      : 'text-ink-primary';
                const prefix = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ';

                return (
                  <tr key={line.id} className={rowStyle}>
                    <td className="w-9 select-none border-r border-border-subtle/50 px-1.5 text-right text-ink-secondary tabular-nums">
                      {line.oldLineNo ?? ''}
                    </td>
                    <td className="w-9 select-none border-r border-border-subtle/50 px-1.5 text-right text-ink-secondary tabular-nums">
                      {line.newLineNo ?? ''}
                    </td>
                    <td className="whitespace-pre px-2.5">
                      <span className="mr-1.5 inline-block w-2 select-none">{prefix}</span>
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead>
              <tr className="border-b border-border-subtle bg-bg-surface text-left text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                <th scope="col" colSpan={2} className="w-1/2 border-r border-border-subtle px-2 py-1">
                  Before
                </th>
                <th scope="col" colSpan={2} className="w-1/2 px-2 py-1">
                  After
                </th>
              </tr>
            </thead>
            <tbody>
              {splitRows.map((row) => {
                if (row.rowKind === 'hunk') {
                  return (
                    <tr key={row.id} className="bg-accent/10 text-accent">
                      <td
                        colSpan={4}
                        className="whitespace-pre px-2.5 py-0.5 font-medium tabular-nums"
                      >
                        {row.headerText}
                      </td>
                    </tr>
                  );
                }

                if (row.rowKind === 'meta') {
                  return (
                    <tr key={row.id} className="bg-bg-surface text-ink-secondary">
                      <td colSpan={4} className="whitespace-pre px-2.5 py-0.5 font-medium">
                        {row.headerText}
                      </td>
                    </tr>
                  );
                }

                const leftPrefix = row.left?.kind === 'remove' ? '-' : row.left?.kind === 'context' ? ' ' : '';
                const rightPrefix = row.right?.kind === 'add' ? '+' : row.right?.kind === 'context' ? ' ' : '';

                return (
                  <tr key={row.id}>
                    <td
                      className={`w-9 select-none border-r border-border-subtle/50 px-1.5 text-right text-ink-secondary tabular-nums ${getSplitCellClass(row.left)}`}
                    >
                      {row.left?.lineNo ?? ''}
                    </td>
                    <td
                      className={`overflow-x-auto whitespace-pre border-r border-border-subtle px-2 ${getSplitCellClass(row.left)}`}
                    >
                      {leftPrefix && <span className="mr-1 inline-block w-2 select-none">{leftPrefix}</span>}
                      {row.left?.text ?? ''}
                    </td>
                    <td
                      className={`w-9 select-none border-r border-border-subtle/50 px-1.5 text-right text-ink-secondary tabular-nums ${getSplitCellClass(row.right)}`}
                    >
                      {row.right?.lineNo ?? ''}
                    </td>
                    <td className={`overflow-x-auto whitespace-pre px-2 ${getSplitCellClass(row.right)}`}>
                      {rightPrefix && <span className="mr-1 inline-block w-2 select-none">{rightPrefix}</span>}
                      {row.right?.text ?? ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
