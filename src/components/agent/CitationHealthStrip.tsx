import { useMemo, useState } from 'react';
import { AlertCircle, ArrowDownRight, CheckCircle2, Wrench } from 'lucide-react';
import type { CitationHealthSummary, VerifiedCitation } from '@/types';

export interface CitationHealthStripProps {
  summary: CitationHealthSummary;
  onFocusCitation?: (citation: VerifiedCitation, index: number) => void;
}

export function CitationHealthStrip({
  summary,
  onFocusCitation,
}: CitationHealthStripProps) {
  const [repairedCursor, setRepairedCursor] = useState(0);
  const [unverifiedCursor, setUnverifiedCursor] = useState(0);

  const repairedItems = useMemo(
    () => summary.citations.filter((citation) => citation.status === 'repaired'),
    [summary.citations],
  );
  const unverifiedItems = useMemo(
    () => summary.citations.filter((citation) => citation.status === 'unverified'),
    [summary.citations],
  );

  const total = summary.total;
  const isAllVerified = total > 0 && summary.repaired === 0 && summary.unverified === 0;
  const verifiedPct = total > 0 ? Math.round((summary.verified / total) * 100) : 0;
  const repairedPct = total > 0 ? Math.round((summary.repaired / total) * 100) : 0;
  const unverifiedPct = total > 0 ? Math.max(0, 100 - verifiedPct - repairedPct) : 0;

  if (isAllVerified) {
    const noun = total === 1 ? 'citation' : 'citations';
    return (
      <div className="flex items-center" aria-label="Citation verification summary">
        <span
          title={`${summary.verified}/${total} Verified`}
          className="inline-flex items-center gap-1.5 rounded-full border border-status-verified/40 bg-status-verified/10 px-2.5 py-0.5 text-[11px] font-medium text-status-verified tabular-nums"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            All {total} {noun} verified from AST
          </span>
          <span className="sr-only">
            {' '}
            ({summary.verified}/{total} Verified)
          </span>
        </span>
      </div>
    );
  }

  const handleJumpRepaired = () => {
    if (repairedItems.length === 0) {
      return;
    }
    const idx = repairedCursor % repairedItems.length;
    const target = repairedItems[idx];
    if (target) {
      onFocusCitation?.(target, idx);
      setRepairedCursor((idx + 1) % repairedItems.length);
    }
  };

  const handleJumpUnverified = () => {
    if (unverifiedItems.length === 0) {
      return;
    }
    const idx = unverifiedCursor % unverifiedItems.length;
    const target = unverifiedItems[idx];
    if (target) {
      onFocusCitation?.(target, idx);
      setUnverifiedCursor((idx + 1) % unverifiedItems.length);
    }
  };

  return (
    <div
      className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-bg-elevated px-2.5 py-2 text-[11px]"
      aria-label="Citation verification summary"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono tabular-nums">
          <span className="inline-flex items-center gap-1 font-medium text-status-verified">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {summary.verified}/{total} Verified
          </span>
          <span aria-hidden="true" className="text-border-subtle">
            •
          </span>
          <span className="inline-flex items-center gap-1 text-status-repaired">
            <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
            {summary.repaired} Auto-Repaired
          </span>
          <span aria-hidden="true" className="text-border-subtle">
            •
          </span>
          <span className="inline-flex items-center gap-1 text-status-unverified">
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            {summary.unverified} Unverified
          </span>
        </div>

        {(repairedItems.length > 0 || unverifiedItems.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {repairedItems.length > 0 && (
              <button
                type="button"
                onClick={handleJumpRepaired}
                aria-label="Jump to repaired citation"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 text-[10px] font-medium text-status-repaired hover:bg-status-repaired/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
                Repaired
              </button>
            )}
            {unverifiedItems.length > 0 && (
              <button
                type="button"
                onClick={handleJumpUnverified}
                aria-label="Jump to unverified citation"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-unverified/40 bg-status-unverified/10 px-1.5 py-0.5 text-[10px] font-medium text-status-unverified hover:bg-status-unverified/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
                Unverified
              </button>
            )}
          </div>
        )}
      </div>

      {total > 0 && (
        <div
          aria-hidden="true"
          className="flex h-1 w-full overflow-hidden rounded-full bg-bg-canvas"
        >
          {verifiedPct > 0 && (
            <div className="bg-status-verified" style={{ width: `${verifiedPct}%` }} />
          )}
          {repairedPct > 0 && (
            <div className="bg-status-repaired" style={{ width: `${repairedPct}%` }} />
          )}
          {unverifiedPct > 0 && (
            <div className="bg-status-unverified" style={{ width: `${unverifiedPct}%` }} />
          )}
        </div>
      )}
    </div>
  );
}
