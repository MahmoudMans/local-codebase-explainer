import type { RuntimeMode } from '@/types';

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

export interface OllamaBenchmarkResult {
  model: string;
  tokensPerSec: number;
  evalCount: number;
  durationMs: number;
}

export interface OllamaCorsCommands {
  macosLinux: string;
  windowsPowerShell: string;
}

export interface OllamaDiagnostics {
  status: OllamaConnectionStatus;
  baseUrl: string;
  origin: string;
  isHttpsOrigin: boolean;
  models: OllamaInstalledModel[];
  runningModels: OllamaRunningModel[];
  corsCommands: OllamaCorsCommands;
  lastError?: string;
  benchmark?: OllamaBenchmarkResult;
}

export interface OllamaModelDetails {
  model: string;
  family?: string;
  parameterSize?: string;
  quantization?: string;
  contextLength?: number;
  capabilities?: string[];
}

export interface RamTierRecommendation {
  tier: '8GB' | '16GB' | '32GB+';
  fastPlannerModel: string;
  primaryModel: string;
  recommendedNumCtx: number;
}

export type ChatMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface ChatMessage {
  role: ChatMessageRole;
  content: string;
  tool_calls?: ChatToolCall[];
  tool_name?: string;
}

export interface OllamaToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface StreamChatOptions {
  model: string;
  messages: ChatMessage[];
  numCtx?: number;
  temperature?: number;
  format?: 'json' | Record<string, unknown>;
  tools?: OllamaToolDefinition[];
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}

export interface StreamChatResult {
  content: string;
  toolCalls?: ChatToolCall[];
  model?: string;
  doneReason?: string;
  promptEvalCount?: number;
  evalCount?: number;
  evalDurationNs?: number;
  totalDurationNs?: number;
  durationMs: number;
  aborted: boolean;
}

/**
 * Backend-agnostic chat provider contract shared by Mode A (Ollama)
 * and future Mode B (WebLLM WebGPU worker) implementations.
 */
export interface LlmChatProvider {
  readonly mode: RuntimeMode;
  chat(options: StreamChatOptions): Promise<StreamChatResult>;
}

export interface OllamaClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  origin?: string;
}

export interface ProbeConnectionOptions {
  origin?: string;
  signal?: AbortSignal;
  includeModelDetails?: boolean;
}
