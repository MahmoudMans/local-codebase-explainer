import { useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Wrench } from 'lucide-react';
import type { VerifiedCitation } from '@/types';
import { buildCitationDomKey } from './citationUtils';
import { HoverPeekCard } from './HoverPeekCard';
import type { GetSnippetLinesFn } from './types';

export interface CitationBadgeProps {
  citation: VerifiedCitation;
  getSnippetLines?: GetSnippetLinesFn;
  onJumpToCitation?: (citation: VerifiedCitation) => void;
}

const BADGE_STYLES = {
  verified: {
    className:
      'border-status-verified/40 bg-status-verified/10 text-status-verified hover:bg-status-verified/20',
    statusLabel: 'verified',
    Icon: CheckCircle2,
  },
  repaired: {
    className:
      'border-status-repaired/40 bg-status-repaired/10 text-status-repaired hover:bg-status-repaired/20',
    statusLabel: 'auto-repaired',
    Icon: Wrench,
  },
  unverified: {
    className:
      'border-status-unverified/40 bg-status-unverified/10 text-status-unverified hover:bg-status-unverified/20',
    statusLabel: 'unverified',
    Icon: AlertCircle,
  },
} as const;

export function CitationBadge({
  citation,
  getSnippetLines,
  onJumpToCitation,
}: CitationBadgeProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const peekId = useId();
  const [isOpen, setIsOpen] = useState(false);

  const meta = BADGE_STYLES[citation.status];
  const StatusIcon = meta.Icon;
  const domKey = buildCitationDomKey(citation);

  const titleText = useMemo(() => {
    if (citation.status === 'repaired') {
      const origin = citation.originalFilePath ? `Original: ${citation.originalFilePath}. ` : '';
      return `Auto-repaired citation. ${origin}${citation.reason ?? ''}`.trim();
    }
    if (citation.status === 'unverified') {
      return `Unverified citation. ${citation.reason ?? ''}`.trim();
    }
    return `Verified citation: ${citation.label}`;
  }, [citation]);

  const snippet = useMemo(() => {
    if (!isOpen || citation.status === 'unverified' || !getSnippetLines) {
      return null;
    }
    return getSnippetLines(citation.filePath, citation.startLine, citation.endLine);
  }, [citation.endLine, citation.filePath, citation.startLine, citation.status, getSnippetLines, isOpen]);

  return (
    <span
      className="relative inline-flex align-baseline"
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
    >
      <button
        ref={buttonRef}
        type="button"
        data-citation-status={citation.status}
        data-citation-key={domKey}
        title={titleText}
        aria-label={`${citation.label} (${meta.statusLabel})`}
        aria-describedby={isOpen ? peekId : undefined}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && isOpen) {
            event.stopPropagation();
            setIsOpen(false);
          }
        }}
        onClick={() => onJumpToCitation?.(citation)}
        className={`inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${meta.className}`}
      >
        <StatusIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{citation.label}</span>
      </button>

      {isOpen && (
        <HoverPeekCard
          id={peekId}
          citation={citation}
          snippet={snippet}
          anchorElement={buttonRef.current}
        />
      )}
    </span>
  );
}
