import { useMemo, useState } from 'react';
import {
  Bot,
  FileCode2,
  FileX2,
  Info,
  Search,
  Unlink2,
  X,
} from 'lucide-react';
import type {
  DeadCodeReport,
  OrphanModuleCandidate,
  UnusedExportCandidate,
} from '@/engine/audit/prescan';

export type DeadCodeCandidatePayload =
  | {
      kind: 'unused_export';
      candidate: UnusedExportCandidate;
      prompt: string;
    }
  | {
      kind: 'orphan_module';
      candidate: OrphanModuleCandidate;
      prompt: string;
    };

export interface DeadCodeExplorerProps {
  report: DeadCodeReport;
  onOpenFile: (filePath: string, line?: number) => void;
  onVerifyWithAgent: (candidate: DeadCodeCandidatePayload) => void;
}

type DeadCodeTab = 'unused_exports' | 'orphan_modules';

function buildUnusedExportPrompt(candidate: UnusedExportCandidate): string {
  return [
    `Verify whether exported symbol \`${candidate.exportName}\` in \`${candidate.filePath}:L${candidate.line}-L${candidate.endLine}\` is genuinely unused before recommending removal.`,
    `Check for dynamic references: string literals matching "${candidate.exportName}", dynamic import()/require(), reflection/registry lookups, route registrations, barrel re-exports, and public API entry points.`,
    'Report exact file:line citations for any reference found, or confirm safe-to-deprecate status.',
  ].join(' ');
}

function buildOrphanModulePrompt(candidate: OrphanModuleCandidate): string {
  return [
    `Verify whether module \`${candidate.filePath}\` (fanIn=0, ${candidate.exportCount} exports, ${candidate.lineCount} LOC) is genuinely orphaned before recommending removal.`,
    `Check for dynamic references: dynamic import()/require() paths, framework conventions, CLI scripts, config references, and string-based plugin/module loaders.`,
    'Cite verified file:line evidence before recommending deletion or archival.',
  ].join(' ');
}

export function DeadCodeExplorer({
  report,
  onOpenFile,
  onVerifyWithAgent,
}: DeadCodeExplorerProps) {
  const [activeTab, setActiveTab] = useState<DeadCodeTab>('unused_exports');
  const [query, setQuery] = useState('');

  const trimmedQuery = query.trim().toLowerCase();

  const filteredExports = useMemo(() => {
    if (!trimmedQuery) {
      return report.unusedExports;
    }
    return report.unusedExports.filter(
      (item) =>
        item.exportName.toLowerCase().includes(trimmedQuery) ||
        item.filePath.toLowerCase().includes(trimmedQuery) ||
        item.snippet.toLowerCase().includes(trimmedQuery),
    );
  }, [report.unusedExports, trimmedQuery]);

  const filteredOrphans = useMemo(() => {
    if (!trimmedQuery) {
      return report.orphanModules;
    }
    return report.orphanModules.filter(
      (item) =>
        item.filePath.toLowerCase().includes(trimmedQuery) ||
        item.language.toLowerCase().includes(trimmedQuery),
    );
  }, [report.orphanModules, trimmedQuery]);

  return (
    <section
      aria-label="Dead-Code and Orphan Module Explorer"
      className="flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <header className="flex flex-col gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Unlink2 className="h-4 w-4 shrink-0 text-status-repaired" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold tracking-tight">
              Dead-Code Explorer
            </h2>
          </div>
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
            {report.unusedExports.length + report.orphanModules.length} candidates
          </span>
        </div>

        <p className="flex items-start gap-1.5 rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 text-[11px] text-ink-secondary">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-verified" aria-hidden="true" />
          <span>
            <strong className="font-medium text-ink-primary">
              {report.excludedEntryPoints.length} entry points excluded
            </strong>{' '}
            automatically (main, index.*, routes, package.json main/exports, and test files).
          </span>
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Dead-code candidate views" className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'unused_exports'}
              onClick={() => setActiveTab('unused_exports')}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                activeTab === 'unused_exports'
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Unused Exports</span>
              <span className="font-mono text-[10px] tabular-nums">
                ({filteredExports.length})
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'orphan_modules'}
              onClick={() => setActiveTab('orphan_modules')}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                activeTab === 'orphan_modules'
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <FileX2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Orphan Modules</span>
              <span className="font-mono text-[10px] tabular-nums">
                ({filteredOrphans.length})
              </span>
            </button>
          </div>

          <div className="relative flex min-w-44 flex-1 items-center">
            <Search
              className="pointer-events-none absolute start-2 h-3.5 w-3.5 text-ink-secondary"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter path or symbol..."
              aria-label="Filter dead-code candidates"
              className="w-full rounded border border-border-subtle bg-bg-canvas py-1 ps-7 pe-7 font-mono text-[11px] text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear dead-code filter"
                className="absolute end-1 inline-flex h-5 w-5 items-center justify-center rounded text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </header>

      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === 'unused_exports' ? (
          filteredExports.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-secondary">
              {report.unusedExports.length === 0
                ? 'No unused export candidates detected.'
                : 'No unused exports match the current filter.'}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {filteredExports.map((candidate) => (
                <li
                  key={`${candidate.filePath}::${candidate.exportName}::${candidate.line}`}
                  className="flex flex-col gap-1.5 rounded border border-border-subtle bg-bg-canvas p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-semibold text-ink-primary">
                        {candidate.exportName}
                      </span>
                      {candidate.kind && (
                        <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                          {candidate.kind}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenFile(candidate.filePath, candidate.line)}
                        className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-accent tabular-nums hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      >
                        {candidate.filePath}:L{candidate.line}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onVerifyWithAgent({
                          kind: 'unused_export',
                          candidate,
                          prompt: buildUnusedExportPrompt(candidate),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-accent/60 bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      <Bot className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Verify with Agent</span>
                    </button>
                  </div>

                  <code className="truncate rounded border border-border-subtle/70 bg-bg-surface px-2 py-1 font-mono text-[11px] text-ink-secondary">
                    {candidate.snippet}
                  </code>
                  <p className="text-[11px] text-status-unverified">{candidate.reason}</p>
                </li>
              ))}
            </ul>
          )
        ) : filteredOrphans.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-secondary">
            {report.orphanModules.length === 0
              ? 'No orphan module candidates detected.'
              : 'No orphan modules match the current filter.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {filteredOrphans.map((candidate) => (
              <li
                key={candidate.filePath}
                className="flex flex-col gap-1.5 rounded border border-border-subtle bg-bg-canvas p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenFile(candidate.filePath, 1)}
                      className="truncate rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-xs font-medium text-accent hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      {candidate.filePath}
                    </button>
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                      {candidate.language}
                    </span>
                    <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                      {candidate.lineCount} LOC
                    </span>
                    <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                      {candidate.exportCount} exports
                    </span>
                    <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                      fanIn={candidate.fanIn} / fanOut={candidate.fanOut}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onVerifyWithAgent({
                        kind: 'orphan_module',
                        candidate,
                        prompt: buildOrphanModulePrompt(candidate),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-accent/60 bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    <Bot className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Verify with Agent</span>
                  </button>
                </div>
                <p className="text-[11px] text-status-unverified">{candidate.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
