import type { ContextBudgetProfile } from '@/types';
import { estimateTokens } from './estimator';

export type BudgetExceededCode = 'MAX_STEPS_EXCEEDED' | 'MAX_TOKENS_EXCEEDED';

export interface TokenBudgetStepRecord {
  step: number;
  label: string;
  tokens: number;
  cumulativeTokens: number;
}

export interface TokenBudgetStepResult {
  step: number;
  tokensSpent: number;
  remainingTokens: number;
  approachingCeiling: boolean;
}

export class BudgetExceededError extends Error {
  readonly code: BudgetExceededCode;
  readonly spentTokens: number;
  readonly maxEvidenceTokens: number;
  readonly stepsUsed: number;
  readonly maxSteps: number;

  constructor(
    code: BudgetExceededCode,
    message: string,
    state: {
      spentTokens: number;
      maxEvidenceTokens: number;
      stepsUsed: number;
      maxSteps: number;
    },
  ) {
    super(message);
    this.name = 'BudgetExceededError';
    this.code = code;
    this.spentTokens = state.spentTokens;
    this.maxEvidenceTokens = state.maxEvidenceTokens;
    this.stepsUsed = state.stepsUsed;
    this.maxSteps = state.maxSteps;
  }
}

export class TokenBudgetTracker {
  private readonly profile: ContextBudgetProfile;
  private _tokensSpent = 0;
  private _stepsUsed = 0;
  private _history: TokenBudgetStepRecord[] = [];

  constructor(profile: ContextBudgetProfile) {
    this.profile = { ...profile };
  }

  get spentTokens(): number {
    return this._tokensSpent;
  }

  get stepsUsed(): number {
    return this._stepsUsed;
  }

  get maxEvidenceTokens(): number {
    return this.profile.maxEvidenceTokens;
  }

  get maxSteps(): number {
    return this.profile.maxSteps;
  }

  get remainingTokens(): number {
    return Math.max(0, this.profile.maxEvidenceTokens - this._tokensSpent);
  }

  get remainingSteps(): number {
    return Math.max(0, this.profile.maxSteps - this._stepsUsed);
  }

  get history(): readonly TokenBudgetStepRecord[] {
    return this._history.map((entry) => ({ ...entry }));
  }

  canAfford(tokens: number): boolean {
    if (!Number.isFinite(tokens) || tokens < 0) {
      return false;
    }
    return (
      this._stepsUsed < this.profile.maxSteps &&
      this._tokensSpent + tokens <= this.profile.maxEvidenceTokens
    );
  }

  isApproachingCeiling(ratio = 0.85): boolean {
    if (this.profile.maxEvidenceTokens <= 0) {
      return true;
    }
    return this._tokensSpent / this.profile.maxEvidenceTokens >= ratio;
  }

  isExhausted(): boolean {
    return (
      this._stepsUsed >= this.profile.maxSteps ||
      this._tokensSpent >= this.profile.maxEvidenceTokens
    );
  }

  recordStep(tokens: number, label = 'step'): TokenBudgetStepResult {
    if (!Number.isFinite(tokens) || tokens < 0) {
      throw new RangeError(`Token increment must be a non-negative finite number, received ${tokens}`);
    }

    if (this._stepsUsed >= this.profile.maxSteps) {
      throw new BudgetExceededError(
        'MAX_STEPS_EXCEEDED',
        `Budget step limit exceeded (${this.profile.maxSteps} max steps)`,
        {
          spentTokens: this._tokensSpent,
          maxEvidenceTokens: this.profile.maxEvidenceTokens,
          stepsUsed: this._stepsUsed,
          maxSteps: this.profile.maxSteps,
        },
      );
    }

    if (this._tokensSpent + tokens > this.profile.maxEvidenceTokens) {
      throw new BudgetExceededError(
        'MAX_TOKENS_EXCEEDED',
        `Evidence token ceiling exceeded (${this._tokensSpent + tokens} > ${this.profile.maxEvidenceTokens})`,
        {
          spentTokens: this._tokensSpent,
          maxEvidenceTokens: this.profile.maxEvidenceTokens,
          stepsUsed: this._stepsUsed,
          maxSteps: this.profile.maxSteps,
        },
      );
    }

    this._stepsUsed += 1;
    this._tokensSpent += tokens;
    this._history.push({
      step: this._stepsUsed,
      label,
      tokens,
      cumulativeTokens: this._tokensSpent,
    });

    return {
      step: this._stepsUsed,
      tokensSpent: this._tokensSpent,
      remainingTokens: this.remainingTokens,
      approachingCeiling: this.isApproachingCeiling(),
    };
  }

  recordText(text: string, label = 'text'): TokenBudgetStepResult {
    return this.recordStep(estimateTokens(text), label);
  }

  /**
   * Accounts for pre-loop evidence tokens (such as the automatic skeleton-first `get_repo_map`)
   * without consuming one of the LLM's `maxSteps` tool iterations.
   */
  reserveEvidenceTokens(tokens: number, label = 'evidence'): void {
    if (!Number.isFinite(tokens) || tokens <= 0) {
      return;
    }
    const clamped = Math.min(tokens, this.remainingTokens);
    if (clamped <= 0) {
      return;
    }
    this._tokensSpent += clamped;
    this._history.push({
      step: 0,
      label,
      tokens: clamped,
      cumulativeTokens: this._tokensSpent,
    });
  }

  reset(): void {
    this._tokensSpent = 0;
    this._stepsUsed = 0;
    this._history = [];
  }
}
