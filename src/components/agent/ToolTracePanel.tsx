import { useEffect, useState } from 'react';
import { AlertCircle, CheckSquare, ChevronDown, Square, Terminal, Wrench } from 'lucide-react';
import { formatCompactArgs, formatDurationMs } from './citationUtils';
import type { AgentTraceStep } from './types';
import './agent.css';

export interface ToolTracePanelProps {
  traceSteps: readonly AgentTraceStep[];
  checklist?: readonly string[];
  totalTokens?: number;
  durationMs?: number;
  repairedOnce?: boolean;
  isStreaming?: boolean;
}

function readStringArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readNumberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Generates calm, human-readable narration for each read-only agent tool call.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function narrateToolStep(step: AgentTraceStep): string {
  const { args } = step;
  switch (step.tool) {
    case 'read_file_lines': {
      const filePath = readStringArg(args, 'filePath') ?? 'source file';
      const startLine = readNumberArg(args, 'startLine');
      const endLine = readNumberArg(args, 'endLine');
      if (startLine !== undefined && endLine !== undefined) {
        return startLine === endLine
          ? `Reading ${filePath} (L${startLine})`
          : `Reading ${filePath} (L${startLine}–L${endLine})`;
      }
      if (startLine !== undefined) {
        return `Reading ${filePath} (from L${startLine})`;
      }
      return `Reading ${filePath}`;
    }
    case 'read_file_skeleton': {
      const filePath = readStringArg(args, 'filePath') ?? 'source file';
      return `Scanning signatures in ${filePath}`;
    }
    case 'find_references': {
      const symbolName = readStringArg(args, 'symbolName') ?? 'symbol';
      return `Tracing callers of ${symbolName}`;
    }
    case 'get_dependents': {
      const filePath = readStringArg(args, 'filePath') ?? 'file';
      return `Checking blast radius of ${filePath}`;
    }
    case 'get_dependencies': {
      const filePath = readStringArg(args, 'filePath') ?? 'file';
      return `Mapping imports from ${filePath}`;
    }
    case 'grep_code': {
      const pattern = readStringArg(args, 'pattern') ?? 'query';
      const clipped = pattern.length > 48 ? `${pattern.slice(0, 45)}…` : pattern;
      return `Searching codebase for "${clipped}"`;
    }
    case 'search_symbols': {
      const query = readStringArg(args, 'query') ?? 'symbol';
      return `Searching symbols for "${query}"`;
    }
    case 'get_repo_map': {
      const scopePath = readStringArg(args, 'scopePath');
      return scopePath ? `Loading repository map (${scopePath})` : 'Loading repository map';
    }
    case 'list_directory_tree': {
      const path = readStringArg(args, 'path');
      return path ? `Listing files in ${path}` : 'Listing repository files';
    }
    case 'get_prescan_findings': {
      const filePath = readStringArg(args, 'filePath');
      const category = readStringArg(args, 'category');
      if (filePath) {
        return `Checking pre-scan findings in ${filePath}`;
      }
      if (category) {
        return `Checking ${category} pre-scan findings`;
      }
      return 'Checking pre-scan findings';
    }
  }
}

export function ToolTracePanel({
  traceSteps,
  checklist,
  totalTokens,
  durationMs,
  repairedOnce,
  isStreaming = false,
}: ToolTracePanelProps) {
  const [open, setOpen] = useState(isStreaming);

  useEffect(() => {
    if (isStreaming) {
      setOpen(true);
    }
  }, [isStreaming]);

  const computedTokens =
    totalTokens ?? traceSteps.reduce((acc, step) => acc + step.tokensUsed, 0);
  const computedDuration =
    durationMs ?? traceSteps.reduce((acc, step) => acc + step.durationMs, 0);
  const stepLabel = traceSteps.length === 1 ? '1 step' : `${traceSteps.length} steps`;

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="ce-trace-details rounded-md border border-border-subtle bg-bg-elevated text-xs"
    >
      <summary className="select-none rounded-md px-2.5 py-1.5 hover:bg-bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        <ChevronDown
          className="ce-trace-chevron h-3.5 w-3.5 shrink-0 text-ink-secondary"
          aria-hidden="true"
        />
        <Terminal className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span className="font-medium text-ink-primary">Trace</span>
        <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
          ({stepLabel}
          {computedTokens > 0 ? ` • ${computedTokens.toLocaleString()} tok` : ''}
          {computedDuration > 0 ? ` • ${formatDurationMs(computedDuration)}` : ''})
        </span>
        {repairedOnce && (
          <span className="ml-auto inline-flex items-center gap-1 rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 text-[10px] font-medium text-status-repaired">
            <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
            Repaired 1×
          </span>
        )}
        {isStreaming && (
          <span
            className={`${repairedOnce ? '' : 'ml-auto'} inline-flex items-center gap-1 text-[10px] font-medium text-accent`}
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
            Live
          </span>
        )}
      </summary>

      <div className="space-y-2.5 border-t border-border-subtle bg-bg-canvas p-2.5">
        {checklist && checklist.length > 0 && (
          <div>
            <p className="mb-1 text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
              Investigation Checklist
            </p>
            <ol className="m-0 list-none space-y-1 p-0">
              {checklist.map((item, index) => {
                const done = !isStreaming || index < traceSteps.length;
                return (
                  <li
                    key={`${index}-${item}`}
                    className="flex items-start gap-1.5 text-[11px] text-ink-secondary"
                  >
                    {done ? (
                      <CheckSquare
                        className="mt-0.5 h-3 w-3 shrink-0 text-status-verified"
                        aria-hidden="true"
                      />
                    ) : (
                      <Square
                        className="mt-0.5 h-3 w-3 shrink-0 text-ink-secondary"
                        aria-hidden="true"
                      />
                    )}
                    <span className={done ? 'text-ink-primary' : 'text-ink-secondary'}>{item}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {traceSteps.length > 0 ? (
          <ol className="m-0 list-none space-y-1.5 p-0">
            {traceSteps.map((step) => {
              const argsSummary = formatCompactArgs(step.args);
              const narration = narrateToolStep(step);
              return (
                <li
                  key={`${step.step}-${step.tool}`}
                  className="rounded-md border border-border-subtle bg-bg-surface p-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded bg-bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
                        #{step.step}
                      </span>
                      <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent">
                        {step.tool}
                      </span>
                      {step.modelUsed && (
                        <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                          {step.modelUsed}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[10px] text-ink-secondary tabular-nums">
                      <span>{step.linesRead} lines</span>
                      <span>{step.tokensUsed} tok</span>
                      <span>{formatDurationMs(step.durationMs)}</span>
                    </div>
                  </div>
                  <p className="m-0 mt-1.5 text-[11px] font-medium text-ink-primary">{narration}</p>
                  {argsSummary && (
                    <p className="m-0 mt-0.5 truncate font-mono text-[10px] text-ink-secondary">
                      {argsSummary}
                    </p>
                  )}
                  {step.summary && (
                    <p className="m-0 mt-1 text-[11px] leading-relaxed text-ink-secondary">
                      {step.summary}
                    </p>
                  )}
                  {step.error && (
                    <p className="m-0 mt-1 inline-flex items-center gap-1 text-[11px] text-status-critical">
                      <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {step.error}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="m-0 text-[11px] text-ink-secondary">Waiting for read-only tool calls…</p>
        )}
      </div>
    </details>
  );
}
