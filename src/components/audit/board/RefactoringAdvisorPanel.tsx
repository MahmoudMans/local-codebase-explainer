import { useMemo } from 'react';
import {
  GitCompareArrows,
  Layers,
  ListChecks,
  Repeat2,
  Scissors,
} from 'lucide-react';
import type { CodeSymbol, PreScanFinding, RepoIndex } from '@/types';
import {
  analyzeCycleBreakers,
  analyzeGodFileSplits,
  buildRefactoringRoadmap,
  type RefactoringTier,
} from '@/engine/audit/triage';
import { ReadOnlyPatchViewer } from './ReadOnlyPatchViewer';

export interface RefactoringAdvisorPanelProps {
  index: RepoIndex;
  findings: readonly PreScanFinding[];
  fileContents: Record<string, string>;
  onJumpToFile?: (filePath: string, line?: number) => void;
  onJumpToSymbol?: (filePath: string, symbolName: string, startLine?: number) => void;
}

const TIER_META: Record<
  RefactoringTier,
  { label: string; badgeClass: string }
> = {
  quick_win: {
    label: 'Quick Wins',
    badgeClass: 'border-status-verified/45 bg-status-verified/10 text-status-verified',
  },
  targeted_split: {
    label: 'Targeted Splits',
    badgeClass: 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired',
  },
  structural: {
    label: 'Structural',
    badgeClass: 'border-status-cycle/45 bg-status-cycle/10 text-status-cycle',
  },
};

export function RefactoringAdvisorPanel({
  index,
  findings,
  fileContents,
  onJumpToFile,
  onJumpToSymbol,
}: RefactoringAdvisorPanelProps) {
  const cycleBreakers = useMemo(
    () => analyzeCycleBreakers(index, fileContents),
    [fileContents, index],
  );
  const godFileSplits = useMemo(() => analyzeGodFileSplits(index), [index]);
  const roadmap = useMemo(
    () => buildRefactoringRoadmap(index, findings, fileContents),
    [fileContents, findings, index],
  );

  const symbolLineLookup = useMemo(() => {
    const map = new Map<string, CodeSymbol>();
    for (const sym of Object.values(index.symbols)) {
      map.set(`${sym.filePath}\0${sym.name}`, sym);
    }
    return map;
  }, [index.symbols]);

  const roadmapByTier = useMemo(() => {
    return {
      quick_win: roadmap.filter((item) => item.tier === 'quick_win'),
      targeted_split: roadmap.filter((item) => item.tier === 'targeted_split'),
      structural: roadmap.filter((item) => item.tier === 'structural'),
    };
  }, [roadmap]);

  return (
    <div className="@container flex h-full flex-col gap-4 overflow-y-auto bg-bg-canvas p-3 text-ink-primary">
      {/* Prioritized Refactoring Roadmap */}
      <section aria-label="Prioritized refactoring roadmap" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
            Prioritized Refactoring Roadmap
          </h2>
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
            {roadmap.length} items
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 @lg:grid-cols-3">
          {(['quick_win', 'targeted_split', 'structural'] as const).map((tier) => {
            const meta = TIER_META[tier];
            const items = roadmapByTier[tier];

            return (
              <div
                key={tier}
                className="flex flex-col gap-2 rounded border border-border-subtle bg-bg-surface p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${meta.badgeClass}`}
                  >
                    {meta.label}
                  </span>
                  <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                    {items.length}
                  </span>
                </div>

                {items.length === 0 ? (
                  <p className="text-[11px] text-ink-secondary">No items in this tier.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {items.map((item) => (
                      <li
                        key={item.id}
                        className="rounded border border-border-subtle bg-bg-canvas/70 p-2"
                      >
                        <div className="text-xs font-medium leading-snug text-ink-primary">
                          {item.title}
                        </div>
                        <div className="mt-1 text-[11px] text-ink-secondary">{item.summary}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                            Hub {item.hubScore.toFixed(2)}
                          </span>
                          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                            Blast {item.blastRadius}
                          </span>
                          <span className="rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-accent">
                            Score {item.impactScore.toFixed(1)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Cycle-Breaker Advisor */}
      <section aria-label="Cycle-breaker advisor" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Repeat2 className="h-4 w-4 shrink-0 text-status-cycle" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
            Cycle-Breaker Advisor
          </h2>
          <span className="rounded border border-status-cycle/40 bg-status-cycle/10 px-1.5 py-0.5 font-mono text-[10px] text-status-cycle tabular-nums">
            {cycleBreakers.length} runtime
          </span>
        </div>

        {cycleBreakers.length === 0 ? (
          <div className="rounded border border-border-subtle bg-bg-surface px-3 py-4 text-xs text-ink-secondary">
            No runtime circular import cycles detected.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {cycleBreakers.map((advice) => (
              <article
                key={advice.cycleId}
                className="flex flex-col gap-2.5 rounded border border-status-cycle/40 bg-bg-surface p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-xs font-medium text-status-cycle">
                    <GitCompareArrows className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{advice.cyclePaths.join(' → ')}</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      Hub {advice.hubScore.toFixed(2)}
                    </span>
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      Blast {advice.blastRadius}
                    </span>
                  </div>
                </div>

                <p className="text-xs leading-5 text-ink-secondary">
                  Sever weakest edge{' '}
                  <span className="font-mono text-ink-primary">
                    {advice.weakestEdge.fromPath} → {advice.weakestEdge.toPath}
                  </span>{' '}
                  by extracting shared contracts into{' '}
                  <span className="font-mono text-accent">{advice.neutralModulePath}</span>.
                </p>

                {advice.extractedSymbols.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold uppercase text-ink-secondary">
                      Extract symbols:
                    </span>
                    {advice.extractedSymbols.map((symName) => {
                      const targetSym = symbolLineLookup.get(
                        `${advice.weakestEdge.toPath}\0${symName}`,
                      );
                      return (
                        <button
                          key={symName}
                          type="button"
                          onClick={() =>
                            onJumpToSymbol?.(
                              advice.weakestEdge.toPath,
                              symName,
                              targetSym?.startLine,
                            )
                          }
                          className="cursor-pointer rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {symName}
                        </button>
                      );
                    })}
                  </div>
                )}

                <ReadOnlyPatchViewer
                  diff={advice.suggestedPatchDiff}
                  title={`Cycle-break preview: ${advice.neutralModulePath}`}
                />
              </article>
            ))}
          </div>
        )}
      </section>

      {/* God-File Split Advisor */}
      <section aria-label="God-file split advisor" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Scissors className="h-4 w-4 shrink-0 text-status-repaired" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
            God-File Split Advisor
          </h2>
          <span className="rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 font-mono text-[10px] text-status-repaired tabular-nums">
            {godFileSplits.length}
          </span>
        </div>

        {godFileSplits.length === 0 ? (
          <div className="rounded border border-border-subtle bg-bg-surface px-3 py-4 text-xs text-ink-secondary">
            No oversized or high-coupling God files detected.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {godFileSplits.map((split) => (
              <article
                key={split.filePath}
                className="flex flex-col gap-2.5 rounded border border-border-subtle bg-bg-surface p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToFile?.(split.filePath, 1)}
                    className="cursor-pointer font-mono text-xs font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {split.filePath}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      {split.lineCount} LOC
                    </span>
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      {split.exportCount} exports
                    </span>
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      Hub {split.hubScore.toFixed(2)}
                    </span>
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-ink-secondary">
                      Blast {split.blastRadius}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-ink-secondary">{split.reasons.join(' · ')}</p>

                <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
                  {split.proposedModules.map((mod) => (
                    <div
                      key={mod.targetPath}
                      className="flex flex-col gap-1.5 rounded border border-border-subtle bg-bg-canvas/70 p-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                        <span className="truncate font-mono text-[11px] font-medium text-ink-primary">
                          {mod.targetPath}
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-secondary">{mod.rationale}</p>
                      <div className="flex flex-wrap gap-1">
                        {mod.symbols.map((symName) => {
                          const sym = symbolLineLookup.get(`${split.filePath}\0${symName}`);
                          return (
                            <button
                              key={symName}
                              type="button"
                              onClick={() =>
                                onJumpToSymbol?.(split.filePath, symName, sym?.startLine)
                              }
                              className="cursor-pointer rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              {symName}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
