import type { CitationHealthSummary, ToolName } from '@/types';

export interface AgentPreset {
  id: 'architecture' | 'trace_lifecycle' | 'audit' | 'tech_debt' | 'onboarding' | 'docs';
  label: string;
  shortLabel: string;
  description: string;
  prompt: string;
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

export type GetSnippetLinesFn = (
  filePath: string,
  startLine: number,
  endLine: number,
) => string | readonly string[] | null | undefined;

export const DEFAULT_AGENT_PRESETS: readonly AgentPreset[] = [
  {
    id: 'architecture',
    label: 'Architecture',
    shortLabel: 'Arch',
    description: 'Map subsystems, entry points, hub modules, and key dependency boundaries.',
    prompt:
      'Summarize the overall architecture, core subsystems, entry points, and highest fan-in hub modules with verified file:line citations.',
  },
  {
    id: 'trace_lifecycle',
    label: 'Trace Lifecycle',
    shortLabel: 'Lifecycle',
    description: 'Trace a request or execution flow end to end from entry point to storage.',
    prompt:
      'Trace the primary request or execution lifecycle step by step from the entry point through middleware, core logic, and persistence with verified file:line citations.',
  },
  {
    id: 'audit',
    label: 'Audit',
    shortLabel: 'Audit',
    description: 'Inspect security smells, bug risks, error handling gaps, and caller reachability.',
    prompt:
      'Audit the highest-risk security, bug, and reliability hotspots using pre-scan findings and caller context. Distinguish confirmed issues from noise with exact file:line citations.',
  },
  {
    id: 'tech_debt',
    label: 'Tech Debt',
    shortLabel: 'Tech Debt',
    description: 'Spot circular dependencies, god files, high complexity functions, and refactor targets.',
    prompt:
      'Identify the top circular imports, high-complexity functions, and tightly coupled hub modules, and propose a prioritized refactoring order with file:line citations.',
  },
  {
    id: 'onboarding',
    label: 'Onboarding',
    shortLabel: 'Onboarding',
    description: 'Build a ranked reading order and glossary for someone new to this codebase.',
    prompt:
      'Create a concise 5-to-8 file onboarding reading order starting from entry points, explaining why each file matters and key symbols to inspect first.',
  },
  {
    id: 'docs',
    label: 'Docs',
    shortLabel: 'Docs',
    description: 'Draft grounded module documentation from real exported signatures and behavior.',
    prompt:
      'Draft structured technical documentation for the key modules in scope, summarizing exported APIs, data flow, and caveats with verified file:line citations.',
  },
];
