import { useId, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileCode2,
  Search,
  X,
} from 'lucide-react';
import { buildOnboardingTour, type OnboardingStep } from '@/engine/onboarding';
import type { RepoIndex } from '@/types';
import { estimateReadMinutes } from './OnboardingDock';

export interface OnboardingTourPanelProps {
  index: RepoIndex;
  fileContents: Record<string, string>;
  maxSteps?: number;
  activeFilePath?: string | null;
  activeStepIndex?: number;
  completedPaths?: readonly string[];
  onActiveStepIndexChange?: (nextIndex: number) => void;
  onToggleStepCompleted?: (filePath: string) => void;
  onOpenStep: (filePath: string, startLine?: number, endLine?: number) => void;
}

type ActiveTab = 'playlist' | 'glossary';

function formatRange(startLine: number, endLine: number): string {
  return endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
}

function getPrimaryRange(step: OnboardingStep): {
  startLine?: number;
  endLine?: number;
} {
  const primary = step.keySymbols[0];
  if (!primary) return {};
  return { startLine: primary.startLine, endLine: primary.endLine };
}

/**
 * Guided Onboarding Tour & Repo Glossary panel (US-3.32):
 * ranked 5–8 file reading playlist with Prev/Next stepper and completion
 * tracking, plus a searchable repository domain glossary with verified jumps.
 */
export function OnboardingTourPanel({
  index,
  fileContents,
  maxSteps = 8,
  activeFilePath = null,
  activeStepIndex,
  completedPaths: controlledCompletedPaths,
  onActiveStepIndexChange,
  onToggleStepCompleted,
  onOpenStep,
}: OnboardingTourPanelProps) {
  const tabIdBase = useId();
  const [activeTab, setActiveTab] = useState<ActiveTab>('playlist');
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [progressState, setProgressState] = useState<{
    repoId: string;
    stepIndex: number;
    completedPaths: Set<string>;
  }>(() => ({
    repoId: index.repoId,
    stepIndex: 0,
    completedPaths: new Set<string>(),
  }));

  const tour = useMemo(
    () => buildOnboardingTour(index, fileContents, { maxSteps }),
    [index, fileContents, maxSteps],
  );

  const isCurrentRepo = progressState.repoId === index.repoId;
  const rawStepIndex =
    activeStepIndex !== undefined
      ? activeStepIndex
      : isCurrentRepo
        ? progressState.stepIndex
        : 0;
  const currentStepIndex =
    tour.steps.length > 0 ? Math.min(Math.max(0, rawStepIndex), tour.steps.length - 1) : 0;
  const completedPaths = useMemo(
    () =>
      controlledCompletedPaths !== undefined
        ? new Set(controlledCompletedPaths)
        : isCurrentRepo
          ? progressState.completedPaths
          : new Set<string>(),
    [controlledCompletedPaths, isCurrentRepo, progressState.completedPaths],
  );

  const activeStep = tour.steps[currentStepIndex];

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    if (!q) return tour.glossary;
    return tour.glossary.filter(
      (entry) =>
        entry.term.toLowerCase().includes(q) ||
        entry.kind.toLowerCase().includes(q) ||
        entry.definition.toLowerCase().includes(q) ||
        entry.filePath.toLowerCase().includes(q),
    );
  }, [tour.glossary, glossaryQuery]);

  const completedCount = tour.steps.filter((s) => completedPaths.has(s.filePath)).length;
  const completionPct =
    tour.steps.length > 0 ? Math.round((completedCount / tour.steps.length) * 100) : 0;
  const totalReadMinutes = useMemo(
    () => tour.steps.reduce((sum, step) => sum + estimateReadMinutes(step.lineCount), 0),
    [tour.steps],
  );

  const selectStep = (nextIndex: number) => {
    const step = tour.steps[nextIndex];
    if (!step) return;
    onActiveStepIndexChange?.(nextIndex);
    if (activeStepIndex === undefined) {
      setProgressState((prev) => ({
        repoId: index.repoId,
        stepIndex: nextIndex,
        completedPaths: prev.repoId === index.repoId ? prev.completedPaths : new Set(),
      }));
    }
    const range = getPrimaryRange(step);
    onOpenStep(step.filePath, range.startLine, range.endLine);
  };

  const toggleCompleted = (filePath: string) => {
    onToggleStepCompleted?.(filePath);
    if (controlledCompletedPaths === undefined) {
      setProgressState((prev) => {
        const nextCompleted = new Set(prev.repoId === index.repoId ? prev.completedPaths : []);
        if (nextCompleted.has(filePath)) {
          nextCompleted.delete(filePath);
        } else {
          nextCompleted.add(filePath);
        }
        return {
          repoId: index.repoId,
          stepIndex: prev.repoId === index.repoId ? prev.stepIndex : 0,
          completedPaths: nextCompleted,
        };
      });
    }
  };

  return (
    <section
      aria-label="Guided onboarding tour"
      className="@container flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <h2 className="sr-only">Guided Onboarding Tour</h2>
      <div
        role="tablist"
        aria-label="Onboarding views"
        className="flex items-center gap-1 border-b border-border-subtle px-2.5 pt-2"
      >
        <button
          id={`${tabIdBase}-playlist-tab`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'playlist'}
          aria-controls={activeTab === 'playlist' ? `${tabIdBase}-playlist-panel` : undefined}
          onClick={() => setActiveTab('playlist')}
          className={`inline-flex items-center gap-1.5 rounded-t border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            activeTab === 'playlist'
              ? 'border-accent text-ink-primary'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reading Playlist</span>
          <span className="rounded bg-bg-elevated px-1.5 py-px font-mono text-[10px] text-ink-secondary tabular-nums">
            {tour.steps.length}
          </span>
        </button>

        <button
          id={`${tabIdBase}-glossary-tab`}
          type="button"
          role="tab"
          aria-selected={activeTab === 'glossary'}
          aria-controls={activeTab === 'glossary' ? `${tabIdBase}-glossary-panel` : undefined}
          onClick={() => setActiveTab('glossary')}
          className={`inline-flex items-center gap-1.5 rounded-t border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            activeTab === 'glossary'
              ? 'border-accent text-ink-primary'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Repo Glossary</span>
          <span className="rounded bg-bg-elevated px-1.5 py-px font-mono text-[10px] text-ink-secondary tabular-nums">
            {tour.glossary.length}
          </span>
        </button>
      </div>

      {activeTab === 'playlist' ? (
        <div
          id={`${tabIdBase}-playlist-panel`}
          role="tabpanel"
          aria-labelledby={`${tabIdBase}-playlist-tab`}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {tour.steps.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-ink-secondary">
              No non-test source files are available to build an onboarding tour yet.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-elevated/40 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentStepIndex <= 0}
                    onClick={() => selectStep(currentStepIndex - 1)}
                    className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 text-xs font-medium text-ink-primary hover:bg-bg-elevated disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Prev
                  </button>
                  <span className="px-1.5 font-mono text-[11px] font-medium text-ink-primary tabular-nums">
                    Step {currentStepIndex + 1} of {tour.steps.length}
                  </span>
                  <button
                    type="button"
                    disabled={currentStepIndex >= tour.steps.length - 1}
                    onClick={() => selectStep(currentStepIndex + 1)}
                    className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 text-xs font-medium text-ink-primary hover:bg-bg-elevated disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    ~{totalReadMinutes} min total
                  </span>
                  <div
                    className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-bg-canvas @md:block"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full bg-status-verified transition-[width]"
                      style={{ width: `${completionPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    {completedCount} / {tour.steps.length} read
                  </span>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                {activeStep && (
                  <article className="rounded-md border border-accent/40 bg-bg-canvas p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent tabular-nums">
                            #{activeStep.stepNumber}
                          </span>
                          <h3 className="truncate text-sm font-semibold text-ink-primary">
                            {activeStep.title}
                          </h3>
                          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                            {activeStep.role}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-ink-secondary">
                          {activeStep.filePath}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const range = getPrimaryRange(activeStep);
                          onOpenStep(activeStep.filePath, range.startLine, range.endLine);
                        }}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-accent/50 bg-accent/10 px-2.5 text-xs font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Open in Reader
                      </button>
                    </div>

                    <p className="mt-2 text-xs leading-relaxed text-ink-primary">
                      {activeStep.whyItMatters}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-secondary tabular-nums">
                      <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-medium text-accent">
                        ~{estimateReadMinutes(activeStep.lineCount)} min read
                      </span>
                      <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5">
                        rank {activeStep.score.toFixed(2)}
                      </span>
                      <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5">
                        fanIn {activeStep.fanIn}
                      </span>
                      <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5">
                        fanOut {activeStep.fanOut}
                      </span>
                      <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5">
                        {activeStep.lineCount} LOC
                      </span>
                    </div>

                    {activeStep.keySymbols.length > 0 && (
                      <div className="mt-3 border-t border-border-subtle pt-2.5">
                        <h4 className="mb-1.5 text-[11px] font-medium text-ink-secondary">
                          Key Symbols to Inspect
                        </h4>
                        <div className="flex flex-wrap gap-1.5">
                          {activeStep.keySymbols.map((sym) => (
                            <button
                              key={sym.id}
                              type="button"
                              onClick={() =>
                                onOpenStep(activeStep.filePath, sym.startLine, sym.endLine)
                              }
                              className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-[11px] text-ink-primary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <span className="font-medium">{sym.name}</span>
                              <span className="text-[10px] text-ink-secondary">
                                {sym.kind}
                              </span>
                              <span className="text-[10px] text-status-verified tabular-nums">
                                {formatRange(sym.startLine, sym.endLine)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                )}

                <ol aria-label="Onboarding reading timeline" className="pl-0.5">
                  {tour.steps.map((step, idx) => {
                    const isSelected = idx === currentStepIndex;
                    const isActiveFile = activeFilePath === step.filePath;
                    const isChecked = completedPaths.has(step.filePath);
                    const isLast = idx === tour.steps.length - 1;
                    const stepMinutes = estimateReadMinutes(step.lineCount);
                    const stepState = isChecked
                      ? 'completed'
                      : isSelected
                        ? 'active'
                        : 'upcoming';

                    return (
                      <li
                        key={step.filePath}
                        data-step-state={stepState}
                        className="relative flex items-start gap-2.5 pb-2 last:pb-0"
                      >
                        {!isLast && (
                          <span
                            aria-hidden="true"
                            className={`absolute bottom-0 left-[11px] top-6 w-px ${
                              isChecked ? 'bg-status-verified' : 'bg-border-subtle'
                            }`}
                          />
                        )}

                        <span
                          aria-hidden="true"
                          className={`relative z-10 mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] tabular-nums ${
                            isChecked
                              ? 'bg-status-verified text-bg-canvas'
                              : isSelected
                                ? 'border-2 border-accent bg-bg-canvas font-semibold text-accent ring-2 ring-accent/25'
                                : 'border border-border-subtle bg-bg-elevated font-medium text-ink-secondary'
                          }`}
                        >
                          {isChecked ? (
                            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          ) : (
                            step.stepNumber
                          )}
                        </span>

                        <div
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-md border px-2.5 py-1.5 transition-colors ${
                            isSelected
                              ? 'border-accent/40 bg-accent/10'
                              : isActiveFile
                                ? 'border-border-subtle bg-bg-elevated'
                                : 'border-transparent hover:border-border-subtle hover:bg-bg-elevated'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => selectStep(idx)}
                            className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <span
                              className={`truncate font-mono text-xs ${
                                isChecked
                                  ? 'text-ink-secondary line-through'
                                  : 'font-medium text-ink-primary'
                              }`}
                            >
                              {step.filePath}
                            </span>
                            <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                              {step.role} · ~{stepMinutes} min read · {step.score.toFixed(2)}
                            </span>
                          </button>

                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleCompleted(step.filePath)}
                            aria-label={`Mark ${step.filePath} as read`}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-500 focus-visible:outline-2 focus-visible:outline-accent"
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>

                {tour.excludedTestCount > 0 && (
                  <p className="text-[11px] text-ink-secondary">
                    Excluded {tour.excludedTestCount} test file
                    {tour.excludedTestCount === 1 ? '' : 's'} from onboarding order.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div
          id={`${tabIdBase}-glossary-panel`}
          role="tabpanel"
          aria-labelledby={`${tabIdBase}-glossary-tab`}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="border-b border-border-subtle px-3 py-2">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-secondary"
                aria-hidden="true"
              />
              <input
                type="search"
                value={glossaryQuery}
                onChange={(event) => setGlossaryQuery(event.target.value)}
                placeholder="Search terms, kinds, or files..."
                aria-label="Search glossary"
                className="h-7 w-full rounded border border-border-subtle bg-bg-canvas pl-7 pr-6 text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent"
              />
              {glossaryQuery && (
                <button
                  type="button"
                  onClick={() => setGlossaryQuery('')}
                  aria-label="Clear glossary search"
                  className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {filteredGlossary.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-secondary">
                No glossary entries match &ldquo;{glossaryQuery}&rdquo;.
              </p>
            ) : (
              filteredGlossary.map((entry) => {
                const locLabel = `${entry.filePath}:${formatRange(entry.startLine, entry.endLine)}`;
                return (
                  <article
                    key={entry.id}
                    className="rounded border border-border-subtle bg-bg-canvas p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-ink-primary">
                          {entry.term}
                        </span>
                        <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-px text-[10px] font-medium text-ink-secondary">
                          {entry.kind}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenStep(entry.filePath, entry.startLine, entry.endLine)
                        }
                        className="rounded border border-status-verified/40 bg-status-verified/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-status-verified tabular-nums hover:bg-status-verified/20 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        {locLabel}
                      </button>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      {entry.definition}
                    </p>
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}
