import type { LlmChatProvider } from '@/engine/llm';
import type { ReadOnlyToolExecutor } from '@/engine/tools';
import type {
  CitationHealthSummary,
  CodeSymbol,
  ContextBudgetProfile,
  RepoIndex,
  RuntimeMode,
  ToolName,
} from '@/types';

export type AgentPresetId =
  | 'architecture'
  | 'trace_lifecycle'
  | 'audit'
  | 'tech_debt'
  | 'onboarding'
  | 'docs';

export interface AgentPreset {
  id: AgentPresetId;
  label: string;
  shortLabel: string;
  description: string;
  prompt: string;
}

export type CodeSelectionAction =
  | 'explain_line_by_line'
  | 'find_callers'
  | 'spot_edge_cases'
  | 'check_security'
  | 'draft_refactor_patch';

export interface CodeSelectionRequest {
  action: CodeSelectionAction;
  filePath: string;
  startLine: number;
  endLine: number;
  selectedText: string;
  enclosingSymbol?: CodeSymbol;
}

export interface AgentTraceStep {
  step: number;
  tool: ToolName;
  args: Record<string, unknown>;
  summary: string;
  linesRead: number;
  tokensUsed: number;
  durationMs: number;
  modelUsed?: string;
  error?: string;
}

export interface AgentTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  scopePath?: string;
  presetId?: string;
  modelUsed?: string;
  checklist?: string[];
  traceSteps: AgentTraceStep[];
  citationHealth?: CitationHealthSummary;
  repairedOnce?: boolean;
  totalTokens?: number;
  durationMs?: number;
  stopped?: boolean;
  error?: string;
}

export interface AgentThread {
  id: string;
  repoId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  scopePath?: string;
  turns: AgentTurn[];
}

export type AgentLoopEvent =
  | { type: 'checklist'; checklist: string[] }
  | { type: 'step_start'; step: number; tool: ToolName; args: Record<string, unknown> }
  | { type: 'step_complete'; traceStep: AgentTraceStep }
  | { type: 'token'; delta: string; phase: 'draft' | 'repair' }
  | {
      type: 'repair_start';
      reason: 'malformed_json' | 'citation_verification';
      attempt: number;
      feedback: string;
    }
  | {
      type: 'citation_health';
      citationHealth: CitationHealthSummary;
      repairedOnce: boolean;
    }
  | { type: 'done'; turn: AgentTurn };

export interface RunVerifyAndExplainParams {
  question: string;
  index: RepoIndex;
  toolExecutor: ReadOnlyToolExecutor;
  llmProvider: LlmChatProvider;
  model: string;
  plannerModel?: string;
  synthesizerModel?: string;
  mode: RuntimeMode;
  scopePath?: string;
  presetId?: AgentPresetId | string;
  budgetOverrides?: Partial<ContextBudgetProfile>;
  skeletonFirst?: boolean;
  strictVerification?: boolean;
  history?: AgentTurn[];
  signal?: AbortSignal;
  onEvent?: (event: AgentLoopEvent) => void;
  temperature?: number;
  numCtx?: number;
  turnId?: string;
  createdAt?: number;
}
