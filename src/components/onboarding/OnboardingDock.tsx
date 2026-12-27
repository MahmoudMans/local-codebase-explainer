import { ChevronLeft, X } from 'lucide-react';
import type { OnboardingStep } from '@/engine/onboarding';

export interface OnboardingDockProps {
  steps: readonly OnboardingStep[];
  currentStepIndex: number;
  completedPaths: readonly string[];
  onSelectStep: (nextIndex: number) => void;
  onToggleCompleted: (filePath: string) => void;
  onDismiss: () => void;
}

/**
 * Estimates reading time for a source file in minutes (~65 lines/min, floor 1).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function estimateReadMinutes(lineCount: number): number {
  return Math.max(1, Math.round(Math.max(0, lineCount) / 65));
}

function getBasename(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] ?? filePath;
}

/**
 * Floating bottom walkthrough dock rendered at the bottom of the Code Reader
 * pane while a guided onboarding tour is active.
 */
export function OnboardingDock({
  steps,
  currentStepIndex,
  completedPaths,
  onSelectStep,
  onToggleCompleted,
  onDismiss,
}: OnboardingDockProps) {
  if (steps.length === 0) return null;

  const safeIndex = Math.min(Math.max(0, currentStepIndex), steps.length - 1);
  const currentStep = steps[safeIndex];
  if (!currentStep) return null;

  const nextStep = steps[safeIndex + 1];
  const isLastStep = safeIndex >= steps.length - 1;
  const isRead = completedPaths.includes(currentStep.filePath);
  const readMinutes = estimateReadMinutes(currentStep.lineCount);
  const currentBasename = getBasename(currentStep.filePath);

  return (
    <div
      data-testid="onboarding-dock"
      role="region"
      aria-label="Guided onboarding walkthrough"
      className="ce-popover-surface ce-float-in flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-ink-primary @[660px]:flex-nowrap @[660px]:gap-2.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 whitespace-nowrap rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent tabular-nums">
          Step {safeIndex + 1} of {steps.length}
        </span>
        <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-ink-secondary tabular-nums">
          ~{readMinutes} min read
        </span>
        <span className="hidden h-4 w-px shrink-0 bg-border-subtle @[660px]:block" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span
            title={currentStep.filePath}
            className="min-w-0 truncate font-mono text-xs font-semibold text-ink-primary"
          >
            {currentBasename}
          </span>
          <span
            title={currentStep.whyItMatters}
            className="hidden min-w-0 flex-1 truncate text-xs text-ink-secondary @[440px]:inline"
          >
            {currentStep.whyItMatters}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          aria-pressed={isRead}
          onClick={() => onToggleCompleted(currentStep.filePath)}
          className={`inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
            isRead
              ? 'border-status-verified/45 bg-status-verified/10 text-status-verified'
              : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
          }`}
        >
          <span>{isRead ? 'Read ✓' : 'Mark read'}</span>
        </button>

        <button
          type="button"
          disabled={safeIndex <= 0}
          onClick={() => onSelectStep(safeIndex - 1)}
          className="inline-flex h-7 cursor-pointer items-center gap-0.5 whitespace-nowrap rounded border border-border-subtle bg-bg-canvas px-2 text-xs font-medium text-ink-primary hover:bg-bg-elevated disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Prev</span>
        </button>

        {isLastStep ? (
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded bg-accent px-2.5 text-xs font-medium text-bg-canvas hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            Finish Tour
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onSelectStep(safeIndex + 1)}
            title={nextStep ? `Next: ${nextStep.filePath}` : undefined}
            className="inline-flex h-7 max-w-44 cursor-pointer items-center whitespace-nowrap rounded bg-accent px-2.5 text-xs font-medium text-bg-canvas hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <span className="truncate">
              Next: {nextStep ? getBasename(nextStep.filePath) : ''} →
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss onboarding tour"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded text-ink-secondary hover:bg-bg-canvas hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
