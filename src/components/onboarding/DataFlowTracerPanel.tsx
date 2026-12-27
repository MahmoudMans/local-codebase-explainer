import { useId, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  Play,
  Workflow,
} from 'lucide-react';
import {
  listTraceableEntryPoints,
  traceDataFlow,
  type DataFlowStepKind,
} from '@/engine/onboarding';
import type { RepoIndex } from '@/types';

export interface DataFlowTracerPanelProps {
  index: RepoIndex;
  fileContents: Record<string, string>;
  activeFilePath?: string | null;
  maxDepth?: number;
  onJumpToLocation: (filePath: string, startLine: number, endLine: number) => void;
  onOpenDiagram?: (mermaidSource: string, title: string, entryFilePath: string) => void;
}

const STEP_KIND_META: Record<
  DataFlowStepKind,
  { label: string; className: string }
> = {
  entry: {
    label: 'Entry',
    className: 'border-accent/50 bg-accent/10 text-accent',
  },
  internal_call: {
    label: 'Call',
    className: 'border-border-subtle bg-bg-elevated text-ink-secondary',
  },
  storage: {
    label: 'Storage',
    className: 'border-status-repaired/50 bg-status-repaired/10 text-status-repaired',
  },
  external: {
    label: 'External',
    className: 'border-status-verified/50 bg-status-verified/10 text-status-verified',
  },
};

function formatRange(startLine: number, endLine: number): string {
  return endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
}

/**
 * Interactive Route / Function End-to-End Data-Flow Tracer (US-3.18):
 * walks downstream calls into a numbered execution narrative with verified
 * jump links, inline code snippet peeks, and sanitized Mermaid sequence output.
 */
export function DataFlowTracerPanel({
  index,
  fileContents,
  activeFilePath = null,
  maxDepth = 5,
  onJumpToLocation,
  onOpenDiagram,
}: DataFlowTracerPanelProps) {
  const selectId = useId();
  const depthId = useId();
  const entryPoints = useMemo(() => listTraceableEntryPoints(index), [index]);

  const [selectedValue, setSelectedValue] = useState<string>('');
  const [depth, setDepth] = useState<number>(maxDepth);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(() => new Set());
  const [showMermaid, setShowMermaid] = useState(false);
  const [copied, setCopied] = useState(false);

  const options = useMemo(() => {
    const list = entryPoints.map((entry) => ({
      value: entry.id,
      label: entry.label,
      filePath: entry.filePath,
      symbolId: entry.symbolId,
    }));

    if (activeFilePath && index.files[activeFilePath]) {
      const hasActive = list.some((opt) => opt.filePath === activeFilePath);
      if (!hasActive) {
        list.unshift({
          value: `file::${activeFilePath}`,
          label: `Current file: ${activeFilePath}`,
          filePath: activeFilePath,
          symbolId: undefined,
        });
      }
    }

    return list;
  }, [entryPoints, activeFilePath, index.files]);

  const effectiveOption = useMemo(() => {
    if (selectedValue) {
      const exact = options.find((opt) => opt.value === selectedValue);
      if (exact) return exact;
    }
    if (activeFilePath) {
      const matchingActive = options.find((opt) => opt.filePath === activeFilePath);
      if (matchingActive) return matchingActive;
    }
    return options[0] ?? null;
  }, [selectedValue, options, activeFilePath]);

  const trace = useMemo(() => {
    if (!effectiveOption) return null;
    return traceDataFlow(index, fileContents, {
      filePath: effectiveOption.filePath,
      symbolId: effectiveOption.symbolId,
      maxDepth: depth,
    });
  }, [index, fileContents, effectiveOption, depth]);

  const toggleSnippet = (stepNumber: number) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepNumber)) {
        next.delete(stepNumber);
      } else {
        next.add(stepNumber);
      }
      return next;
    });
  };

  const handleCopyMermaid = async () => {
    if (!trace) return;
    try {
      await navigator.clipboard?.writeText(trace.sequenceDiagramMermaid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      aria-label="Data flow tracer"
      className="@container flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <div className="flex flex-wrap items-end gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <label
            htmlFor={selectId}
            className="text-[11px] font-medium text-ink-secondary"
          >
            Entry point / handler
          </label>
          <select
            id={selectId}
            aria-label="Entry point"
            value={effectiveOption?.value ?? ''}
            onChange={(event) => {
              setSelectedValue(event.target.value);
              setExpandedSteps(new Set());
            }}
            className="h-7 w-full rounded border border-border-subtle bg-bg-canvas px-2 font-mono text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            {options.length === 0 ? (
              <option value="">No entry points detected</option>
            ) : (
              options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor={depthId}
            className="text-[11px] font-medium text-ink-secondary"
          >
            Max Depth
          </label>
          <select
            id={depthId}
            aria-label="Max Depth"
            value={depth}
            onChange={(event) => setDepth(Number(event.target.value))}
            className="h-7 rounded border border-border-subtle bg-bg-canvas px-2 font-mono text-xs text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-accent"
          >
            {[2, 3, 4, 5, 6].map((val) => (
              <option key={val} value={val}>
                {val} hops
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          aria-expanded={showMermaid}
          disabled={!trace}
          onClick={() => setShowMermaid((prev) => !prev)}
          className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2.5 text-xs font-medium text-ink-primary hover:bg-bg-elevated disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
          {showMermaid ? 'Hide Sequence Mermaid' : 'Show Sequence Mermaid'}
        </button>
      </div>

      {!trace ? (
        <div className="px-4 py-8 text-center text-xs text-ink-secondary">
          Select a route, entry function, or open file to trace downstream execution flow.
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-secondary tabular-nums">
            <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 py-0.5 text-ink-primary">
              <Play className="h-3 w-3 text-accent" aria-hidden="true" />
              {trace.steps.length} step{trace.steps.length === 1 ? '' : 's'}
            </span>
            <span className="rounded border border-border-subtle bg-bg-canvas px-2 py-0.5">
              {trace.visitedFiles.length} file{trace.visitedFiles.length === 1 ? '' : 's'}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 py-0.5">
              <Database className="h-3 w-3 text-status-repaired" aria-hidden="true" />
              {trace.storageBoundaries.length} storage
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 py-0.5">
              <Globe className="h-3 w-3 text-status-verified" aria-hidden="true" />
              {trace.externalBoundaries.length} external
            </span>
            {trace.cycleEdges.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-status-cycle/50 bg-status-cycle/10 px-2 py-0.5 text-status-cycle">
                <GitBranch className="h-3 w-3" aria-hidden="true" />
                {trace.cycleEdges.length} cycle guarded
              </span>
            )}
            {trace.truncatedByDepth && (
              <span className="rounded border border-status-repaired/50 bg-status-repaired/10 px-2 py-0.5 text-status-repaired">
                Depth capped ({trace.maxDepth})
              </span>
            )}
          </div>

          {showMermaid && (
            <div className="rounded-md border border-border-subtle bg-bg-canvas">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-2.5 py-1.5">
                <span className="text-[11px] font-medium text-ink-secondary">
                  Sanitized Mermaid Sequence Diagram
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyMermaid}
                    className="inline-flex h-6 items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 text-[11px] font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 text-status-verified" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy Mermaid
                      </>
                    )}
                  </button>
                  {onOpenDiagram && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenDiagram(
                          trace.sequenceDiagramMermaid,
                          `${trace.entrySymbolName} Sequence`,
                          trace.entryFilePath,
                        )
                      }
                      className="inline-flex h-6 items-center gap-1 rounded border border-accent/50 bg-accent/10 px-2 text-[11px] font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      Open in Diagram Canvas
                    </button>
                  )}
                </div>
              </div>
              <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed text-ink-primary">
                <code>{trace.sequenceDiagramMermaid}</code>
              </pre>
            </div>
          )}

          <ol className="space-y-2">
            {trace.steps.map((step) => {
              const meta = STEP_KIND_META[step.kind];
              const isExpanded = expandedSteps.has(step.stepNumber);
              const locLabel = `${step.filePath}:${formatRange(step.startLine, step.endLine)}`;

              return (
                <li
                  key={`${step.stepNumber}-${step.filePath}-${step.symbolName}`}
                  className="rounded-md border border-border-subtle bg-bg-canvas p-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-bg-elevated px-1.5 py-px font-mono text-[10px] font-semibold text-ink-primary tabular-nums">
                          {step.stepNumber}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-px text-[10px] font-medium ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                        {step.cycleDetected && (
                          <span className="inline-flex items-center gap-0.5 rounded border border-status-cycle/50 bg-status-cycle/10 px-1.5 py-px text-[10px] font-medium text-status-cycle">
                            <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                            Cycle stopped
                          </span>
                        )}
                        <span className="font-mono text-xs font-semibold text-ink-primary">
                          {step.symbolName}
                        </span>
                      </div>

                      {step.kind !== 'entry' && (
                        <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-ink-secondary">
                          <span className="truncate">{step.fromFile}</span>
                          <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate text-ink-primary">{step.toFile}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToLocation(step.filePath, step.startLine, step.endLine)
                        }
                        className="rounded border border-status-verified/40 bg-status-verified/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-status-verified tabular-nums hover:bg-status-verified/20 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        {locLabel}
                      </button>

                      {step.snippetLines.length > 0 && (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleSnippet(step.stepNumber)}
                          className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-[10px] font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <Code2 className="h-3 w-3" aria-hidden="true" />
                          {isExpanded ? 'Hide code' : 'Peek code'}
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="mt-1.5 text-xs text-ink-secondary">{step.summary}</p>

                  {isExpanded && step.snippetLines.length > 0 && (
                    <pre className="mt-2 overflow-x-auto rounded border border-border-subtle bg-bg-surface p-2 font-mono text-[11px] leading-relaxed">
                      <code>
                        {step.snippetLines.map((lineText, idx) => (
                          <div key={idx} className="flex gap-2.5">
                            <span className="w-7 shrink-0 select-none text-right text-ink-secondary tabular-nums">
                              {step.startLine + idx}
                            </span>
                            <span className="whitespace-pre text-ink-primary">
                              {lineText}
                            </span>
                          </div>
                        ))}
                      </code>
                    </pre>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
