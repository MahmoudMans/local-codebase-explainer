export type OllamaConnectionStatus =
  | 'connected'
  | 'cors_blocked'
  | 'not_running'
  | 'mixed_content_blocked'
  | 'checking';

export interface OllamaInstalledModel {
  name: string;
  sizeBytes: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  contextLength?: number;
}

export interface OllamaRunningModel {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt?: string;
}

export interface OllamaDiagnostics {
  status: OllamaConnectionStatus;
  baseUrl: string;
  origin: string;
  isHttpsOrigin: boolean;
  models: OllamaInstalledModel[];
  runningModels: OllamaRunningModel[];
  corsCommands: {
    macosLinux: string;
    windowsPowerShell: string;
  };
  lastError?: string;
  benchmark?: {
    model: string;
    tokensPerSec: number;
    evalCount: number;
    durationMs: number;
  };
}

export interface RamTierRecommendation {
  tier: '8GB' | '16GB' | '32GB+';
  fastPlannerModel: string;
  primaryModel: string;
  recommendedNumCtx: number;
}

export const DEFAULT_RAM_TIER_RECOMMENDATIONS: readonly RamTierRecommendation[] = [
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
