import mermaid from 'mermaid';
import type { LlmChatProvider } from '@/engine/llm';
import { MODE_A_BUDGET, MODE_B_BUDGET, type DiagramArtifact, type RepoIndex, type RuntimeMode } from '@/types';
import { buildAstDiagram, type DiagramGenerationOptions } from './generators';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  flowchart: { htmlLabels: false },
});

export type MermaidValidationResult =
  | { valid: true }
  | { valid: false; errorMessage: string; errorLine?: number };

export type MermaidParseFn = (source: string) => Promise<unknown> | unknown;

export interface GenerateValidatedDiagramParams {
  index: RepoIndex;
  kind: DiagramArtifact['kind'];
  mode: RuntimeMode;
  llmProvider?: LlmChatProvider;
  model?: string;
  options?: DiagramGenerationOptions;
  mermaidParseFn?: MermaidParseFn;
  signal?: AbortSignal;
  onProgress?: (status: string) => void;
}

const MERMAID_FENCE_REGEX = /```(?:mermaid)?\s*\r?\n([\s\S]*?)```/i;

/**
 * Strips wrapping markdown code fences from an LLM response so only Mermaid source is validated.
 */
export function extractMermaidSource(raw: string): string {
  const trimmed = raw.trim();
  const match = MERMAID_FENCE_REGEX.exec(trimmed);
  return (match?.[1] ?? trimmed).trim();
}

function extractErrorDetails(err: unknown): { errorMessage: string; errorLine?: number } {
  const errorMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown Mermaid syntax error';

  let errorLine: number | undefined;
  if (typeof err === 'object' && err !== null && 'hash' in err) {
    const hash = (err as { hash?: unknown }).hash;
    if (typeof hash === 'object' && hash !== null) {
      const loc = (hash as { loc?: { first_line?: unknown } }).loc;
      if (typeof loc?.first_line === 'number' && Number.isFinite(loc.first_line)) {
        errorLine = loc.first_line;
      } else {
        const line = (hash as { line?: unknown }).line;
        if (typeof line === 'number' && Number.isFinite(line)) {
          errorLine = line + 1;
        }
      }
    }
  }

  if (errorLine === undefined) {
    const match = /line\s+(\d+)/i.exec(errorMessage);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        errorLine = parsed;
      }
    }
  }

  return errorLine !== undefined ? { errorMessage, errorLine } : { errorMessage };
}

/**
 * Validates Mermaid source locally in strict mode (`securityLevel: 'strict'`).
 * Returns structured syntax diagnostics including line number when reported by the parser.
 */
export async function validateMermaidSyntax(
  source: string,
  mermaidParseFn?: MermaidParseFn,
): Promise<MermaidValidationResult> {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      valid: false,
      errorMessage: 'Mermaid diagram source is empty',
      errorLine: 1,
    };
  }

  try {
    const parsed = mermaidParseFn
      ? await mermaidParseFn(trimmed)
      : await mermaid.parse(trimmed, { suppressErrors: false });

    if (parsed === false) {
      return {
        valid: false,
        errorMessage: 'Mermaid parser rejected the diagram syntax',
      };
    }

    return { valid: true };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      valid: false,
      ...details,
    };
  }
}

function getRepairRetryLimit(mode: RuntimeMode): number {
  switch (mode) {
    case 'ollama':
      return MODE_A_BUDGET.diagramRepairRetries;
    case 'webllm':
      return MODE_B_BUDGET.diagramRepairRetries;
    case 'replay':
      return 0;
  }
}

function buildAttempt0Prompt(
  index: RepoIndex,
  kind: DiagramArtifact['kind'],
  fallback: DiagramArtifact,
): string {
  const diagramDirective =
    kind === 'system_architecture'
      ? 'flowchart TD'
      : kind === 'dependency_graph'
        ? 'flowchart LR'
        : kind === 'sequence'
          ? 'sequenceDiagram'
          : 'classDiagram';

  const nodeList = Object.entries(fallback.nodeBindings)
    .slice(0, 40)
    .map(([id, binding]) => `- ${id}: ${binding.label} (${binding.role ?? 'node'}, fanIn=${binding.fanIn}, fanOut=${binding.fanOut})`)
    .join('\n');

  const edgeHints = fallback.mermaidSource
    .split('\n')
    .filter((line) => /(-->|==>|-\.->|->>|-->>|\.\.>|-->\|)/.test(line))
    .slice(0, 60)
    .join('\n');

  return [
    `Generate a clean, valid Mermaid ${diagramDirective} diagram for repository "${index.name}".`,
    'Strict syntax rules:',
    '- Output ONLY raw Mermaid diagram code (no prose, no explanations).',
    '- Keep node IDs strictly alphanumeric + underscore (reuse the exact IDs listed below so UI click bindings match).',
    '- Always wrap labels containing spaces, parentheses, brackets, slashes, or colons in double quotes.',
    '- Never include HTML tags, angle brackets (< or >), or inline scripts.',
    '',
    'Nodes (ID: label):',
    nodeList || '(none)',
    '',
    'Clustered adjacency edges:',
    edgeHints || '(none)',
  ].join('\n');
}

function buildRepairPrompt(
  brokenDraft: string,
  validation: Extract<MermaidValidationResult, { valid: false }>,
): string {
  const locationPrefix =
    validation.errorLine !== undefined ? `Line ${validation.errorLine}: ` : '';

  return [
    'Fix ONLY the Mermaid syntax error below with a minimal patch. Output ONLY valid Mermaid code.',
    '',
    `Parser error: ${locationPrefix}${validation.errorMessage}`,
    '',
    'Broken Mermaid draft:',
    brokenDraft,
  ].join('\n');
}

/**
 * Generates a validated `DiagramArtifact` using a bounded local LLM self-repair loop
 * backed by a guaranteed-parseable deterministic AST fallback (`US-3.22`).
 */
export async function generateValidatedDiagram(
  params: GenerateValidatedDiagramParams,
): Promise<DiagramArtifact> {
  const { index, kind, mode, llmProvider, model, options, mermaidParseFn, signal, onProgress } =
    params;

  const fallback = buildAstDiagram(index, kind, options);
  const maxRetries = getRepairRetryLimit(mode);

  if (!llmProvider || !model || mode === 'replay' || maxRetries <= 0 || signal?.aborted) {
    return fallback;
  }

  let currentDraft = '';
  let lastValidation: Extract<MermaidValidationResult, { valid: false }> | null = null;
  let attemptsExecuted = 0;

  try {
    onProgress?.('Drafting diagram with local LLM…');
    const initialResponse = await llmProvider.chat({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You emit strictly valid Mermaid diagrams. Return only Mermaid code without commentary or HTML.',
        },
        {
          role: 'user',
          content: buildAttempt0Prompt(index, kind, fallback),
        },
      ],
      temperature: 0.1,
      signal,
    });

    if (initialResponse.aborted || signal?.aborted) {
      return fallback;
    }

    currentDraft = extractMermaidSource(initialResponse.content);
    const initialCheck = await validateMermaidSyntax(currentDraft, mermaidParseFn);
    if (initialCheck.valid) {
      return {
        ...fallback,
        mermaidSource: currentDraft,
        validationStatus: 'llm_valid',
        repairAttempts: 0,
      };
    }

    lastValidation = initialCheck;

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      if (signal?.aborted) {
        return fallback;
      }

      attemptsExecuted = attempt;
      onProgress?.(`Repairing Mermaid syntax (attempt ${attempt}/${maxRetries})…`);

      const repairResponse = await llmProvider.chat({
        model,
        messages: [
          {
            role: 'system',
            content: 'You repair invalid Mermaid syntax using minimal edits. Output only Mermaid code.',
          },
          {
            role: 'user',
            content: buildRepairPrompt(currentDraft, lastValidation),
          },
        ],
        temperature: 0,
        signal,
      });

      if (repairResponse.aborted || signal?.aborted) {
        return fallback;
      }

      currentDraft = extractMermaidSource(repairResponse.content);
      const check = await validateMermaidSyntax(currentDraft, mermaidParseFn);
      if (check.valid) {
        return {
          ...fallback,
          mermaidSource: currentDraft,
          validationStatus: 'llm_repaired',
          repairAttempts: attempt,
        };
      }

      lastValidation = check;
    }
  } catch {
    return {
      ...fallback,
      validationStatus: 'ast_fallback',
      repairAttempts: attemptsExecuted,
    };
  }

  return {
    ...fallback,
    validationStatus: 'ast_fallback',
    repairAttempts: attemptsExecuted,
  };
}
