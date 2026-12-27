import type { AgentPreset, AgentPresetId, CodeSelectionAction, CodeSelectionRequest } from './types';

/**
 * 6 one-click investigation presets matching Blueprint US-3.17.
 */
export const AGENT_PRESETS: readonly AgentPreset[] = [
  {
    id: 'architecture',
    label: 'Architecture Overview',
    shortLabel: 'Arch',
    description: 'Map subsystems, key hubs, entry points, and module boundaries.',
    prompt:
      'Explain the architecture of this repository. Identify entry points, major subsystems, highest fan-in hub modules, and key cross-module dependencies. Cite exact `filePath:Lstart-Lend` locations for every claim.',
  },
  {
    id: 'trace_lifecycle',
    label: 'Trace Lifecycle',
    shortLabel: 'Trace',
    description: 'Walk through an end-to-end request or execution flow step by step.',
    prompt:
      'Trace the primary end-to-end request/execution lifecycle from entry point through routing, business logic, and data/storage boundaries. Cite exact `filePath:Lstart-Lend` ranges for every hop.',
  },
  {
    id: 'audit',
    label: 'Security & Bug Audit',
    shortLabel: 'Audit',
    description: 'Inspect deterministic pre-scan findings and verify real risk vs false positives.',
    prompt:
      'Audit the repository for security smells and likely bugs starting with `get_prescan_findings`. For the top findings, inspect enclosing functions and callers to classify confirmed risk vs likely false positive. Cite exact `filePath:Lstart-Lend` ranges.',
  },
  {
    id: 'tech_debt',
    label: 'Tech Debt & Hotspots',
    shortLabel: 'Debt',
    description: 'Spot circular imports, high-complexity functions, and dead exports.',
    prompt:
      'Identify the top tech debt and refactoring hotspots (circular import cycles, high cyclomatic complexity, brittle high fan-in hubs, and probable unused exports). Rank improvements as Quick Wins vs Structural Refactors with `filePath:Lstart-Lend` citations.',
  },
  {
    id: 'onboarding',
    label: 'Onboarding Guide',
    shortLabel: 'Onboard',
    description: 'Curate the first 5–8 files to read and key repository terminology.',
    prompt:
      'Create a concise onboarding guide listing the top 5–8 files a new developer should read first, ordered from entry points through core hubs. Explain why each file matters, key symbols to watch, and cite `filePath:Lstart-Lend` locations.',
  },
  {
    id: 'docs',
    label: 'Module Documentation',
    shortLabel: 'Docs',
    description: 'Summarize public exports, contracts, and usage grounded in AST signatures.',
    prompt:
      'Draft grounded technical documentation covering the public APIs, exported symbols, types, and module contracts in scope. Reference exact signatures and `filePath:Lstart-Lend` locations without inventing APIs.',
  },
];

export function getAgentPreset(id: AgentPresetId): AgentPreset | undefined {
  return AGENT_PRESETS.find((preset) => preset.id === id);
}

const SELECTION_ACTION_INSTRUCTIONS: Record<CodeSelectionAction, string> = {
  explain_line_by_line:
    'Explain this code selection step by step (line by line), covering inputs, control flow, side effects, and return values. Cite exact `filePath:Lstart-Lend` locations.',
  find_callers:
    'Find all definitions and cross-file callers of the selected symbol/block using `find_references` and `get_dependents`, then summarize its blast radius with exact `filePath:Lstart-Lend` citations.',
  spot_edge_cases:
    'Identify edge cases, boundary conditions, null/empty handling gaps, concurrency/async pitfalls, and error-swallowing risks in this selection. Cite exact `filePath:Lstart-Lend` locations.',
  check_security:
    'Check this selection for security assumptions and vulnerabilities (injection, auth bypass, secret exposure, unsafe HTML/eval, path traversal) and verify caller sanitization. Cite exact `filePath:Lstart-Lend` locations.',
  draft_refactor_patch:
    'Draft a simpler, safer refactor proposal as a **read-only unified diff preview** (never write or modify files on disk). Preserve behavior, explain trade-offs, and cite exact `filePath:Lstart-Lend` locations.',
};

/**
 * Builds a scoped agent prompt from a code-reader text selection context action (US-3.19).
 */
export function buildSelectionPrompt(req: CodeSelectionRequest): string {
  const citation = `${req.filePath}:L${req.startLine}-L${req.endLine}`;
  const instruction = SELECTION_ACTION_INSTRUCTIONS[req.action];
  const symbolHeader = req.enclosingSymbol
    ? `Enclosing symbol: \`${req.enclosingSymbol.name}\` (${req.enclosingSymbol.kind}, CC=${req.enclosingSymbol.cyclomaticComplexity}) — \`${req.enclosingSymbol.signature}\`\n`
    : '';

  return [
    instruction,
    '',
    `Target range: \`${citation}\``,
    symbolHeader.trimEnd(),
    '```',
    req.selectedText,
    '```',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}
