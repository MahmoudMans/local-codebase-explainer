import { getBudgetProfile } from '@/engine/budget/estimator';
import {
  MODE_A_BUDGET,
  MODE_B_BUDGET,
  type ContextBudgetProfile,
  type RuntimeMode,
} from '@/types';

export interface UserBudgetControls {
  maxSteps: number;
  maxLinesPerRead: number;
  repoMapMaxTokens: number;
  maxEvidenceTokens: number;
  skeletonFirst: boolean;
  strictVerification: boolean;
}

export interface NumericRange {
  min: number;
  max: number;
}

export interface BudgetControlBounds {
  maxSteps: NumericRange;
  maxLinesPerRead: NumericRange;
  repoMapMaxTokens: NumericRange;
  maxEvidenceTokens: NumericRange;
}

export type TokenMeterLevel = 'ok' | 'warning' | 'ceiling';

export interface TokenMeterState {
  ratio: number;
  percent: number;
  level: TokenMeterLevel;
}

const MODE_A_BOUNDS: BudgetControlBounds = {
  maxSteps: { min: 1, max: MODE_A_BUDGET.maxSteps },
  maxLinesPerRead: { min: 20, max: MODE_A_BUDGET.maxLinesPerRead },
  repoMapMaxTokens: { min: 200, max: MODE_A_BUDGET.repoMapMaxTokens },
  maxEvidenceTokens: { min: 1000, max: MODE_A_BUDGET.maxEvidenceTokens },
};

const MODE_B_BOUNDS: BudgetControlBounds = {
  maxSteps: { min: 1, max: MODE_B_BUDGET.maxSteps },
  maxLinesPerRead: { min: 20, max: MODE_B_BUDGET.maxLinesPerRead },
  repoMapMaxTokens: { min: 200, max: MODE_B_BUDGET.repoMapMaxTokens },
  maxEvidenceTokens: { min: 800, max: MODE_B_BUDGET.maxEvidenceTokens },
};

function clampInt(value: number | undefined, range: NumericRange, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

/**
 * Returns the enforced min/max bounds for user-editable budget controls under a runtime mode.
 * Upper ceilings match MODE_A_BUDGET (Ollama) and MODE_B_BUDGET (WebLLM / Replay) verbatim.
 */
export function getBudgetControlBounds(mode: RuntimeMode): BudgetControlBounds {
  return mode === 'ollama' ? MODE_A_BOUNDS : MODE_B_BOUNDS;
}

/**
 * Seeds default user budget controls from MODE_A_BUDGET (ollama) or MODE_B_BUDGET (webllm/replay).
 */
export function createDefaultBudgetControls(mode: RuntimeMode): UserBudgetControls {
  const base = getBudgetProfile(mode);
  return {
    maxSteps: base.maxSteps,
    maxLinesPerRead: base.maxLinesPerRead,
    repoMapMaxTokens: base.repoMapMaxTokens,
    maxEvidenceTokens: base.maxEvidenceTokens,
    skeletonFirst: true,
    strictVerification: true,
  };
}

/**
 * Merges and clamps partial control updates strictly within the active runtime mode's caps.
 */
export function clampBudgetControls(
  mode: RuntimeMode,
  partial: Partial<UserBudgetControls>,
): UserBudgetControls {
  const defaults = createDefaultBudgetControls(mode);
  const bounds = getBudgetControlBounds(mode);

  return {
    maxSteps: clampInt(partial.maxSteps, bounds.maxSteps, defaults.maxSteps),
    maxLinesPerRead: clampInt(
      partial.maxLinesPerRead,
      bounds.maxLinesPerRead,
      defaults.maxLinesPerRead,
    ),
    repoMapMaxTokens: clampInt(
      partial.repoMapMaxTokens,
      bounds.repoMapMaxTokens,
      defaults.repoMapMaxTokens,
    ),
    maxEvidenceTokens: clampInt(
      partial.maxEvidenceTokens,
      bounds.maxEvidenceTokens,
      defaults.maxEvidenceTokens,
    ),
    skeletonFirst:
      typeof partial.skeletonFirst === 'boolean' ? partial.skeletonFirst : defaults.skeletonFirst,
    strictVerification:
      typeof partial.strictVerification === 'boolean'
        ? partial.strictVerification
        : defaults.strictVerification,
  };
}

/**
 * Converts user controls into a fresh ContextBudgetProfile enforcing the mode ceiling.
 */
export function toContextBudgetProfile(
  mode: RuntimeMode,
  controls: UserBudgetControls,
): ContextBudgetProfile {
  const clamped = clampBudgetControls(mode, controls);
  return getBudgetProfile(mode, {
    maxSteps: clamped.maxSteps,
    maxLinesPerRead: clamped.maxLinesPerRead,
    repoMapMaxTokens: clamped.repoMapMaxTokens,
    maxEvidenceTokens: clamped.maxEvidenceTokens,
  });
}

/**
 * Evaluates live token meter status (amber warning >= 85%, crimson alert >= 100%).
 */
export function getTokenMeterState(
  tokensUsed: number,
  maxEvidenceTokens: number,
): TokenMeterState {
  if (!Number.isFinite(maxEvidenceTokens) || maxEvidenceTokens <= 0) {
    return { ratio: 1, percent: 100, level: 'ceiling' };
  }
  const safeUsed = Number.isFinite(tokensUsed) ? Math.max(0, tokensUsed) : 0;
  const ratio = safeUsed / maxEvidenceTokens;
  const percent = Math.min(100, Math.round(ratio * 100));
  const level: TokenMeterLevel =
    ratio >= 1 ? 'ceiling' : ratio >= 0.85 ? 'warning' : 'ok';

  return { ratio, percent, level };
}
