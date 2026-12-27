import type { RepoIndex } from './repo';
import type { ToolInputMap, ToolName, ToolOutputMap } from './tools';

export interface RawRepoFile {
  path: string; // POSIX-normalized repo-relative path
  content: string;
  sizeBytes: number;
  mtimeMs?: number;
}

export interface AnalysisIndexFilterOptions {
  skipTests?: boolean;
  skipGenerated?: boolean;
  maxFileSizeKb?: number;
}

export interface AnalysisIndexRequest {
  type: 'INDEX_REPO';
  requestId: string;
  repoId: string;
  name: string;
  files: RawRepoFile[];
  previousIndex?: RepoIndex;
  wasmBaseUrl?: string;
  filterOptions?: AnalysisIndexFilterOptions;
}

export interface AnalysisToolRequest<T extends ToolName = ToolName> {
  type: 'RUN_TOOL';
  requestId: string;
  repoId: string;
  tool: T;
  args: ToolInputMap[T];
}

export interface AnalysisCancelRequest {
  type: 'CANCEL';
  requestId: string;
}

export type AnalysisWorkerRequest =
  | AnalysisIndexRequest
  | AnalysisToolRequest
  | AnalysisCancelRequest;

export interface AnalysisProgressEvent {
  type: 'PROGRESS';
  requestId: string;
  stage: 'filtering' | 'wasm_load' | 'parsing' | 'graph' | 'prescan' | 'search_index' | 'done';
  completed: number;
  total: number;
  currentFile?: string;
}

export interface AnalysisIndexResultEvent {
  type: 'INDEX_RESULT';
  requestId: string;
  index: RepoIndex;
  reparsedFiles: number;
  reusedFiles: number;
  durationMs: number;
}

export interface AnalysisToolResultEvent<T extends ToolName = ToolName> {
  type: 'TOOL_RESULT';
  requestId: string;
  tool: T;
  output: ToolOutputMap[T];
  durationMs: number;
}

export interface AnalysisCancelledEvent {
  type: 'CANCELLED';
  requestId: string;
}

export interface AnalysisErrorEvent {
  type: 'ERROR';
  requestId: string;
  message: string;
  code?: 'CANCELLED' | 'WASM_LOAD_FAILED' | 'INDEX_NOT_READY' | 'TOOL_ERROR' | 'INTERNAL';
}

export type AnalysisWorkerResponse =
  | AnalysisProgressEvent
  | AnalysisIndexResultEvent
  | AnalysisToolResultEvent
  | AnalysisCancelledEvent
  | AnalysisErrorEvent;

// === Worker 2: Opt-in Browser WebLLM (WebGPU) ===

export interface WebLLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface WebLLMLoadRequest {
  type: 'LOAD_MODEL';
  requestId: string;
  modelId: string;
}

export interface WebLLMGenerateRequest {
  type: 'GENERATE';
  requestId: string;
  messages: WebLLMMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface WebLLMAbortRequest {
  type: 'ABORT';
  requestId: string;
}

export interface WebLLMUnloadRequest {
  type: 'UNLOAD';
  requestId: string;
}

export type WebLLMWorkerRequest =
  | WebLLMLoadRequest
  | WebLLMGenerateRequest
  | WebLLMAbortRequest
  | WebLLMUnloadRequest;

export interface WebLLMLoadProgressEvent {
  type: 'LOAD_PROGRESS';
  requestId: string;
  progress: number; // 0..1
  text: string;
}

export interface WebLLMReadyEvent {
  type: 'MODEL_READY';
  requestId: string;
  modelId: string;
}

export interface WebLLMTokenEvent {
  type: 'TOKEN';
  requestId: string;
  delta: string;
}

export interface WebLLMDoneEvent {
  type: 'DONE';
  requestId: string;
  fullText: string;
  durationMs: number;
}

export interface WebLLMErrorEvent {
  type: 'ERROR';
  requestId: string;
  message: string;
  code?: 'WEBGPU_UNAVAILABLE' | 'LOAD_FAILED' | 'ABORTED' | 'GENERATE_FAILED';
}

export type WebLLMWorkerResponse =
  | WebLLMLoadProgressEvent
  | WebLLMReadyEvent
  | WebLLMTokenEvent
  | WebLLMDoneEvent
  | WebLLMErrorEvent;
