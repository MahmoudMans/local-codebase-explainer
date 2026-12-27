import { MODE_A_BUDGET, MODE_B_BUDGET, type ContextBudgetProfile, type RuntimeMode } from '@/types';

/**
 * Fast, deterministic character-based token estimator (~4 UTF-16 code units per token).
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}

/**
 * Returns a fresh ContextBudgetProfile for the given runtime mode with optional defined overrides.
 * Never mutates the exported MODE_A_BUDGET or MODE_B_BUDGET constants.
 */
export function getBudgetProfile(
  mode: RuntimeMode,
  overrides?: Partial<ContextBudgetProfile>,
): ContextBudgetProfile {
  const base = mode === 'ollama' ? MODE_A_BUDGET : MODE_B_BUDGET;
  const profile: ContextBudgetProfile = { ...base };
  if (!overrides) {
    return profile;
  }
  if (overrides.maxSteps !== undefined) {
    profile.maxSteps = overrides.maxSteps;
  }
  if (overrides.repoMapMaxTokens !== undefined) {
    profile.repoMapMaxTokens = overrides.repoMapMaxTokens;
  }
  if (overrides.maxLinesPerRead !== undefined) {
    profile.maxLinesPerRead = overrides.maxLinesPerRead;
  }
  if (overrides.maxEvidenceTokens !== undefined) {
    profile.maxEvidenceTokens = overrides.maxEvidenceTokens;
  }
  if (overrides.auditBatchSize !== undefined) {
    profile.auditBatchSize = overrides.auditBatchSize;
  }
  if (overrides.diagramRepairRetries !== undefined) {
    profile.diagramRepairRetries = overrides.diagramRepairRetries;
  }
  return profile;
}
