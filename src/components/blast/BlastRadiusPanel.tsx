import { useEffect, useId, useMemo, useState } from 'react';
import { GitBranch, Highlighter, Network, Radar } from 'lucide-react';
import { computeReverseBlastRadius } from '@/engine/graph';
import type { GetDependentsOutput, RepoIndex } from '@/types';

export interface BlastRadiusPanelProps {
  index: RepoIndex;
  activeFilePath?: string | null;
  highlightedPaths?: ReadonlySet<string>;
  onSelectFile: (filePath: string) => void;
  onHighlightPaths: (paths: string[]) => void;
  onOpenDiagramFocus: (targetPath: string, hops: 1 | 2 | 3) => void;
  onBlastResultChange?: (
    targetPath: string,
    hops: 1 | 2 | 3,
    result: GetDependentsOutput,
  ) => void;
}

const HOP_OPTIONS: readonly (1 | 2 | 3)[] = [1, 2, 3];

function splitPath(filePath: string): { baseName: string; dirPath: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { baseName: filePath, dirPath: '' };
  return { baseName: filePath.slice(idx + 1), dirPath: filePath.slice(0, idx) };
}

/**
 * Interactive N-Hop Reverse-BFS Blast-Radius Simulator (US-3.33):
 * groups direct (hop 1) and transitive (hop 2..3) upstream callers with
 * Tree/Diagram highlighting and Diagram focus handoff.
 */
export function BlastRadiusPanel({
  index,
  activeFilePath = null,
  highlightedPaths,
  onSelectFile,
  onHighlightPaths,
  onOpenDiagramFocus,
  onBlastResultChange,
}: BlastRadiusPanelProps) {
  const selectId = useId();
  const filePaths = useMemo(
    () => Object.keys(index.files).sort((a, b) => a.localeCompare(b)),
    [index.files],
  );

  const [manualSelection, setManualSelection] = useState<{
    baseActivePath: string | null;
    path: string;
  } | null>(null);
  const [hopDepth, setHopDepth] = useState<1 | 2 | 3>(2);
  const [highlightEnabled, setHighlightEnabled] = useState(false);

  const effectiveTarget = useMemo(() => {
    if (
      manualSelection &&
      manualSelection.baseActivePath === activeFilePath &&
      index.files[manualSelection.path]
    ) {
      return manualSelection.path;
    }
    if (activeFilePath && index.files[activeFilePath]) {
      return activeFilePath;
    }
    return filePaths[0] ?? '';
  }, [manualSelection, activeFilePath, index.files, filePaths]);

  const runtimeCyclePaths = useMemo(() => {
    const set = new Set<string>();
    for (const cycle of index.circularCycles) {
      if (!cycle.runtimeCycle) continue;
      for (const p of cycle.paths) {
        set.add(p);
      }
    }
    return set;
  }, [index.circularCycles]);

  const blast = useMemo(() => {
    if (!effectiveTarget) return null;
    return computeReverseBlastRadius(effectiveTarget, index.edges, hopDepth);
  }, [effectiveTarget, index.edges, hopDepth]);

  useEffect(() => {
    if (!effectiveTarget || !blast || !onBlastResultChange) return;
    onBlastResultChange(effectiveTarget, hopDepth, blast);
  }, [effectiveTarget, hopDepth, blast, onBlastResultChange]);

  const transitiveLabel =
    hopDepth === 1 ? 'Hop 2+' : hopDepth === 2 ? 'Hop 2' : 'Hops 2–3';

  const groupedHops = useMemo(() => {
    if (!blast) return [];
    const groups: Array<{ hop: number; label: string; paths: string[] }> = [];
    if (blast.direct.length > 0) {
      groups.push({
        hop: 1,
        label: 'Direct Callers — Hop 1',
        paths: blast.direct,
      });
    }
    for (const hop of [2, 3] as const) {
      if (hop > hopDepth) continue;
      const items = blast.transitive
        .filter((entry) => entry.hop === hop)
        .map((entry) => entry.path);
      if (items.length > 0) {
        groups.push({
          hop,
          label: `Transitive — Hop ${hop}`,
          paths: items,
        });
      }
    }
    return groups;
  }, [blast, hopDepth]);

  const buildAllPaths = (target: string, hops: 1 | 2 | 3): string[] => {
    if (!target) return [];
    const result = computeReverseBlastRadius(target, index.edges, hops);
    return [
      target,
      ...result.direct,
      ...result.transitive.map((entry) => entry.path),
    ];
  };

  const isControlledHighlight = highlightedPaths !== undefined;
  const isHighlightActive =
    effectiveTarget.length > 0 &&
    (isControlledHighlight ? highlightedPaths.has(effectiveTarget) : highlightEnabled);

  const handleSelectTarget = (nextPath: string) => {
    setManualSelection({ baseActivePath: activeFilePath, path: nextPath });
    if (isHighlightActive) {
      onHighlightPaths(buildAllPaths(nextPath, hopDepth));
    }
  };

  const handleSelectHop = (nextHop: 1 | 2 | 3) => {
    setHopDepth(nextHop);
    if (isHighlightActive && effectiveTarget) {
      onHighlightPaths(buildAllPaths(effectiveTarget, nextHop));
    }
  };

  const handleToggleHighlight = () => {
    const nextEnabled = !isHighlightActive;
    if (!isControlledHighlight) {
      setHighlightEnabled(nextEnabled);
    }
    if (nextEnabled && effectiveTarget) {
      onHighlightPaths(buildAllPaths(effectiveTarget, hopDepth));
    } else {
      onHighlightPaths([]);
    }
  };

  return (
    <section
      aria-label="Blast radius simulator"
      className="@container flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
          <Radar className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          Blast Radius
        </h2>
        {blast && (
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
            {blast.totalImpacted}
          </span>
        )}
      </div>

      <div className="space-y-2 border-b border-border-subtle px-3 py-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[12rem] flex-1 flex-col gap-1">
            <label
              htmlFor={selectId}
              className="flex items-center gap-1 text-[11px] font-medium text-ink-secondary"
            >
              <Radar className="h-3 w-3 text-accent" aria-hidden="true" />
              Target File
            </label>
            <select
              id={selectId}
              aria-label="Target file"
              value={effectiveTarget}
              onChange={(event) => handleSelectTarget(event.target.value)}
              className="h-7 w-full rounded border border-border-subtle bg-bg-canvas px-2 font-mono text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
            >
              {filePaths.length === 0 ? (
                <option value="">No files indexed</option>
              ) : (
                filePaths.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-ink-secondary">
              Hop Depth
            </span>
            <div className="inline-flex rounded border border-border-subtle bg-bg-canvas p-0.5">
              {HOP_OPTIONS.map((hop) => (
                <button
                  key={hop}
                  type="button"
                  aria-pressed={hopDepth === hop}
                  onClick={() => handleSelectHop(hop)}
                  className={`h-6 rounded px-2 font-mono text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                    hopDepth === hop
                      ? 'bg-accent/20 text-accent'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {hop} {hop === 1 ? 'hop' : 'hops'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={isHighlightActive}
            disabled={!effectiveTarget}
            onClick={handleToggleHighlight}
            className={`inline-flex h-7 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent ${
              isHighlightActive
                ? 'border-status-repaired/60 bg-status-repaired/15 text-status-repaired'
                : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
            Highlight in Tree &amp; Diagram
          </button>

          <button
            type="button"
            disabled={!effectiveTarget}
            onClick={() => effectiveTarget && onOpenDiagramFocus(effectiveTarget, hopDepth)}
            className="inline-flex h-7 items-center gap-1.5 rounded border border-accent/50 bg-accent/10 px-2.5 text-xs font-medium text-accent hover:bg-accent/20 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            View Impact in Diagram
          </button>
        </div>
      </div>

      {!blast ? (
        <div className="px-4 py-8 text-center text-xs text-ink-secondary">
          Select a repository file to simulate reverse-BFS blast radius.
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="min-w-0 rounded border border-border-subtle bg-bg-canvas px-2 py-1.5">
              <div
                title="Total Impacted"
                className="truncate text-[10px] font-medium uppercase tracking-wide text-ink-secondary whitespace-nowrap"
              >
                Total
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-ink-primary tabular-nums">
                {blast.totalImpacted}
              </div>
            </div>
            <div className="min-w-0 rounded border border-border-subtle bg-bg-canvas px-2 py-1.5">
              <div
                title="Direct Callers (Hop 1)"
                className="truncate text-[10px] font-medium uppercase tracking-wide text-ink-secondary whitespace-nowrap"
              >
                Hop 1
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-status-repaired tabular-nums">
                {blast.direct.length}
              </div>
            </div>
            <div className="min-w-0 rounded border border-border-subtle bg-bg-canvas px-2 py-1.5">
              <div
                title="Transitive Callers"
                className="truncate text-[10px] font-medium uppercase tracking-wide text-ink-secondary whitespace-nowrap"
              >
                {transitiveLabel}
              </div>
              <div className="mt-0.5 font-mono text-base font-semibold text-accent tabular-nums">
                {blast.transitive.length}
              </div>
            </div>
          </div>

          {groupedHops.length === 0 ? (
            <div className="rounded border border-dashed border-border-subtle bg-bg-canvas px-3 py-6 text-center text-xs text-ink-secondary">
              No upstream callers depend on this file within {hopDepth}{' '}
              {hopDepth === 1 ? 'hop' : 'hops'}.
            </div>
          ) : (
            <div className="space-y-3">
              {groupedHops.map((group) => (
                <div key={group.hop} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-ink-primary">
                      {group.label}
                    </h3>
                    <span className="rounded bg-bg-elevated px-1.5 py-px font-mono text-[10px] text-ink-secondary tabular-nums">
                      {group.paths.length}
                    </span>
                  </div>

                  <ul className="space-y-1">
                    {group.paths.map((callerPath) => {
                      const file = index.files[callerPath];
                      const { baseName, dirPath } = splitPath(callerPath);
                      const inCycle = runtimeCyclePaths.has(callerPath);
                      return (
                        <li key={callerPath}>
                          <button
                            type="button"
                            onClick={() => onSelectFile(callerPath)}
                            aria-label={callerPath}
                            className="flex w-full min-w-0 flex-col gap-0.5 rounded border border-border-subtle bg-bg-canvas px-2.5 py-1.5 text-left transition-colors hover:border-accent/60 hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <div className="flex w-full min-w-0 items-center justify-between gap-1.5">
                              <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-ink-primary">
                                {baseName}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                {file?.isEntryPoint && (
                                  <span className="rounded border border-accent/40 bg-accent/10 px-1 py-px text-[9px] font-medium text-accent">
                                    entry
                                  </span>
                                )}
                                {inCycle && (
                                  <span className="inline-flex items-center gap-0.5 rounded border border-status-cycle/50 bg-status-cycle/10 px-1 py-px text-[9px] font-medium text-status-cycle">
                                    <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                                    cycle
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex w-full min-w-0 items-center justify-between gap-2 font-mono text-[10px] text-ink-secondary tabular-nums">
                              <span className="min-w-0 flex-1 truncate">
                                {dirPath || 'root'}
                              </span>
                              {file && (
                                <span className="shrink-0 whitespace-nowrap">
                                  in {file.fanIn} ·{' '}
                                  <span
                                    className={
                                      file.hubScore >= 0.6
                                        ? 'font-medium text-status-critical'
                                        : 'text-ink-primary'
                                    }
                                  >
                                    hub {file.hubScore.toFixed(2)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
