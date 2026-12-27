import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Wrench } from 'lucide-react';
import type { VerifiedCitation } from '@/types';
import { parseNumberedSnippetLines } from './citationUtils';
import './agent.css';

export interface HoverPeekCardProps {
  id: string;
  citation: VerifiedCitation;
  snippet?: string | readonly string[] | null;
  anchorElement: HTMLElement | null;
  maxPreviewLines?: number;
}

const STATUS_META = {
  verified: {
    label: 'Verified',
    className: 'text-status-verified border-status-verified/40 bg-status-verified/10',
    Icon: CheckCircle2,
  },
  repaired: {
    label: 'Auto-Repaired',
    className: 'text-status-repaired border-status-repaired/40 bg-status-repaired/10',
    Icon: Wrench,
  },
  unverified: {
    label: 'Unverified',
    className: 'text-status-unverified border-status-unverified/40 bg-status-unverified/10',
    Icon: AlertCircle,
  },
} as const;

export function HoverPeekCard({
  id,
  citation,
  snippet,
  anchorElement,
  maxPreviewLines = 16,
}: HoverPeekCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const supportsPopover =
    typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) {
      return;
    }

    if (supportsPopover && typeof card.showPopover === 'function') {
      try {
        if (!card.matches(':popover-open')) {
          card.showPopover();
        }
      } catch {
        // Fallback silently when browser rejects top-layer hint promotion.
      }
    }

    if (anchorElement) {
      const rect = anchorElement.getBoundingClientRect();
      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;
      const cardWidth = Math.min(card.offsetWidth || 420, viewportW - 24);
      const cardHeight = card.offsetHeight || 180;

      const left = Math.max(12, Math.min(rect.left, viewportW - cardWidth - 12));
      const spaceBelow = viewportH - rect.bottom;
      const top =
        spaceBelow < cardHeight + 16 && rect.top > cardHeight + 16
          ? Math.max(12, rect.top - cardHeight - 8)
          : Math.max(12, Math.min(rect.bottom + 8, viewportH - cardHeight - 12));

      setPosition({ top, left });
    }

    return () => {
      if (supportsPopover && typeof card.hidePopover === 'function') {
        try {
          if (card.matches(':popover-open')) {
            card.hidePopover();
          }
        } catch {
          // Ignore teardown race when already detached.
        }
      }
    };
  }, [anchorElement, supportsPopover]);

  const meta = STATUS_META[citation.status];
  const StatusIcon = meta.Icon;
  const parsed =
    citation.status !== 'unverified'
      ? parseNumberedSnippetLines(snippet, citation.startLine, maxPreviewLines)
      : { lines: [], truncatedCount: 0 };

  const popoverAttrs = supportsPopover ? ({ popover: 'hint' } as Record<string, string>) : {};
  const lineRangeText =
    citation.startLine === citation.endLine
      ? `L${citation.startLine}`
      : `L${citation.startLine}-L${citation.endLine}`;

  const card = (
    <div
      ref={cardRef}
      id={id}
      role="tooltip"
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
      className="ce-hover-peek ce-float-in ce-popover-surface w-[min(32rem,calc(100vw-1.5rem))] rounded-md text-left text-ink-primary"
      {...popoverAttrs}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-elevated px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.className}`}
          >
            <StatusIcon className="h-3 w-3" aria-hidden="true" />
            {meta.label}
          </span>
          <span className="truncate font-mono text-[11px] font-medium text-ink-primary">
            {citation.filePath}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
          {lineRangeText}
        </span>
      </div>

      {(citation.originalFilePath || citation.reason) && (
        <div className="border-b border-border-subtle bg-bg-canvas px-2.5 py-1.5 text-[11px] text-ink-secondary">
          {citation.originalFilePath && (
            <p className="font-mono text-[10px] text-status-repaired">
              Original ref: {citation.originalFilePath}
            </p>
          )}
          {citation.reason && <p className="mt-0.5 leading-snug">{citation.reason}</p>}
        </div>
      )}

      {citation.status !== 'unverified' && (
        <div className="max-h-56 overflow-auto bg-bg-canvas p-2 font-mono text-[11px] leading-relaxed">
          {parsed.lines.length > 0 ? (
            <ol className="m-0 list-none space-y-0 p-0">
              {parsed.lines.map((line) => (
                <li key={line.number} className="flex gap-2.5 whitespace-pre">
                  <span
                    aria-hidden="true"
                    className="w-8 shrink-0 select-none text-right text-ink-secondary tabular-nums"
                  >
                    {line.number}
                  </span>
                  <code className="min-w-0 flex-1 text-ink-primary">{line.text || ' '}</code>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-ink-secondary">Line preview unavailable for this snippet.</p>
          )}
          {parsed.truncatedCount > 0 && (
            <p className="mt-1.5 border-t border-border-subtle pt-1 text-[10px] text-ink-secondary tabular-nums">
              +{parsed.truncatedCount} more line{parsed.truncatedCount === 1 ? '' : 's'} — click to open full file
            </p>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-bg-elevated px-2.5 py-1 text-[10px] text-ink-secondary">
        <span>{citation.symbolName ? `Symbol: ${citation.symbolName}` : 'Source reference'}</span>
        <span>Click badge to jump</span>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(card, document.body) : card;
}
