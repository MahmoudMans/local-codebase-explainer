import type { OllamaCorsCommands, RamTierRecommendation } from './types';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

/**
 * Recommended free local coding models by machine RAM (Blueprint Section 5 verbatim).
 */
export const RAM_TIER_RECOMMENDATIONS: readonly RamTierRecommendation[] = [
  {
    tier: '8GB',
    fastPlannerModel: 'qwen2.5-coder:1.5b',
    primaryModel: 'qwen2.5-coder:3b',
    recommendedNumCtx: 8192,
  },
  {
    tier: '16GB',
    fastPlannerModel: 'qwen2.5-coder:3b',
    primaryModel: 'qwen2.5-coder:7b',
    recommendedNumCtx: 16384,
  },
  {
    tier: '32GB+',
    fastPlannerModel: 'qwen2.5-coder:3b',
    primaryModel: 'qwen2.5-coder:14b',
    recommendedNumCtx: 32768,
  },
];

function normalizeOriginString(rawOrigin: string): string {
  const trimmed = rawOrigin.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin;
    }
  } catch {
    // Fall back to sanitized value below
  }
  return trimmed.replace(/["`$\r\n]/g, '').replace(/\/+$/, '') || 'http://localhost:5173';
}

/**
 * Generates copyable shell commands allowing the active browser origin to call local Ollama.
 */
export function buildCorsCommands(origin: string): OllamaCorsCommands {
  const normalized = normalizeOriginString(origin);
  return {
    macosLinux: `OLLAMA_ORIGINS="${normalized}" ollama serve`,
    windowsPowerShell: `$env:OLLAMA_ORIGINS="${normalized}"; ollama serve`,
  };
}
