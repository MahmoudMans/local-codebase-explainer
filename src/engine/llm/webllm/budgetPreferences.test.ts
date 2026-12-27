import { describe, expect, it } from 'vitest';
import { MODE_A_BUDGET, MODE_B_BUDGET } from '@/types';
import {
  clampBudgetControls,
  createDefaultBudgetControls,
  getBudgetControlBounds,
  getTokenMeterState,
  toContextBudgetProfile,
} from './budgetPreferences';

describe('budgetPreferences', () => {
  it('seeds defaults from MODE_A_BUDGET and MODE_B_BUDGET with skeletonFirst and strictVerification enabled', () => {
    expect(createDefaultBudgetControls('ollama')).toEqual({
      maxSteps: MODE_A_BUDGET.maxSteps,
      maxLinesPerRead: MODE_A_BUDGET.maxLinesPerRead,
      repoMapMaxTokens: MODE_A_BUDGET.repoMapMaxTokens,
      maxEvidenceTokens: MODE_A_BUDGET.maxEvidenceTokens,
      skeletonFirst: true,
      strictVerification: true,
    });

    expect(createDefaultBudgetControls('webllm')).toEqual({
      maxSteps: MODE_B_BUDGET.maxSteps,
      maxLinesPerRead: MODE_B_BUDGET.maxLinesPerRead,
      repoMapMaxTokens: MODE_B_BUDGET.repoMapMaxTokens,
      maxEvidenceTokens: MODE_B_BUDGET.maxEvidenceTokens,
      skeletonFirst: true,
      strictVerification: true,
    });

    expect(createDefaultBudgetControls('replay')).toEqual(createDefaultBudgetControls('webllm'));
  });

  it('enforces Mode A and Mode B profile ceilings and lower bounds when clamping', () => {
    const modeABounds = getBudgetControlBounds('ollama');
    const modeBBounds = getBudgetControlBounds('webllm');
    expect(modeABounds.maxSteps.max).toBe(MODE_A_BUDGET.maxSteps);
    expect(modeBBounds.maxSteps.max).toBe(MODE_B_BUDGET.maxSteps);

    expect(
      clampBudgetControls('ollama', {
        maxSteps: 99,
        maxLinesPerRead: 999,
        repoMapMaxTokens: 10000,
        maxEvidenceTokens: 50000,
        skeletonFirst: false,
      }),
    ).toEqual({
      maxSteps: MODE_A_BUDGET.maxSteps,
      maxLinesPerRead: MODE_A_BUDGET.maxLinesPerRead,
      repoMapMaxTokens: MODE_A_BUDGET.repoMapMaxTokens,
      maxEvidenceTokens: MODE_A_BUDGET.maxEvidenceTokens,
      skeletonFirst: false,
      strictVerification: true,
    });

    expect(
      clampBudgetControls('webllm', {
        maxSteps: 0,
        maxLinesPerRead: 5,
        repoMapMaxTokens: 10,
        maxEvidenceTokens: 50,
        strictVerification: false,
      }),
    ).toEqual({
      maxSteps: modeBBounds.maxSteps.min,
      maxLinesPerRead: modeBBounds.maxLinesPerRead.min,
      repoMapMaxTokens: modeBBounds.repoMapMaxTokens.min,
      maxEvidenceTokens: modeBBounds.maxEvidenceTokens.min,
      skeletonFirst: true,
      strictVerification: false,
    });

    expect(
      clampBudgetControls('webllm', {
        maxSteps: Number.NaN,
        maxLinesPerRead: Number.POSITIVE_INFINITY,
        repoMapMaxTokens: 600.7,
      }),
    ).toEqual({
      maxSteps: MODE_B_BUDGET.maxSteps,
      maxLinesPerRead: MODE_B_BUDGET.maxLinesPerRead,
      repoMapMaxTokens: 601,
      maxEvidenceTokens: MODE_B_BUDGET.maxEvidenceTokens,
      skeletonFirst: true,
      strictVerification: true,
    });
  });

  it('converts controls into a fresh ContextBudgetProfile without mutating mode constants', () => {
    const profile = toContextBudgetProfile('webllm', {
      maxSteps: 4,
      maxLinesPerRead: 60,
      repoMapMaxTokens: 650,
      maxEvidenceTokens: 2400,
      skeletonFirst: true,
      strictVerification: true,
    });

    expect(profile).toEqual({
      maxSteps: 4,
      maxLinesPerRead: 60,
      repoMapMaxTokens: 650,
      maxEvidenceTokens: 2400,
      auditBatchSize: MODE_B_BUDGET.auditBatchSize,
      diagramRepairRetries: MODE_B_BUDGET.diagramRepairRetries,
    });
    expect(MODE_B_BUDGET.maxSteps).toBe(5);

    const clampedProfile = toContextBudgetProfile('webllm', {
      maxSteps: 99,
      maxLinesPerRead: 999,
      repoMapMaxTokens: 9999,
      maxEvidenceTokens: 99999,
      skeletonFirst: true,
      strictVerification: true,
    });
    expect(clampedProfile).toEqual(MODE_B_BUDGET);
  });

  it('computes token meter warning and ceiling thresholds cleanly', () => {
    expect(getTokenMeterState(500, 1000)).toEqual({
      ratio: 0.5,
      percent: 50,
      level: 'ok',
    });
    expect(getTokenMeterState(850, 1000)).toEqual({
      ratio: 0.85,
      percent: 85,
      level: 'warning',
    });
    expect(getTokenMeterState(1000, 1000)).toEqual({
      ratio: 1,
      percent: 100,
      level: 'ceiling',
    });
    expect(getTokenMeterState(1250, 1000)).toEqual({
      ratio: 1.25,
      percent: 100,
      level: 'ceiling',
    });
    expect(getTokenMeterState(0, 0).level).toBe('ceiling');
  });
});
