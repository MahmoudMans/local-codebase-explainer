import type { CodeSymbol, DependencyEdge, PreScanFinding } from './repo';

// === Runtime Modes & Context Budget Profiles (Blueprint Section 3) ===

export type RuntimeMode = 'ollama' | 'webllm' | 'replay';

export interface ContextBudgetProfile {
  maxSteps: number;
  repoMapMaxTokens: number;
  maxLinesPerRead: number;
  maxEvidenceTokens: number;
  auditBatchSize: number;
  diagramRepairRetries: number;
}

export const MODE_A_BUDGET: ContextBudgetProfile = {
  maxSteps: 10,
  repoMapMaxTokens: 2500,
  maxLinesPerRead: 200,
  maxEvidenceTokens: 12000,
  auditBatchSize: 25,
  diagramRepairRetries: 3,
};

export const MODE_B_BUDGET: ContextBudgetProfile = {
  maxSteps: 5,
  repoMapMaxTokens: 800,
  maxLinesPerRead: 80,
  maxEvidenceTokens: 3200,
  auditBatchSize: 8,
  diagramRepairRetries: 2,
};

// === 10 Read-Only Toolbelt Contracts (Blueprint Section 4) ===

export interface GetRepoMapInput {
  scopePath?: string;
  maxTokens?: number;
}
export interface GetRepoMapOutput {
  mapText: string;
  includedFiles: number;
  omittedFiles: number;
}

export interface ListDirectoryTreeInput {
  path?: string;
  depth?: number;
  includeTests?: boolean;
}
export interface DirectoryTreeEntry {
  path: string;
  type: 'file' | 'directory';
  language?: string;
  lineCount?: number;
  hubScore?: number;
}
export interface ListDirectoryTreeOutput {
  entries: DirectoryTreeEntry[];
}

export interface SearchSymbolsInput {
  query: string;
  kind?: string;
  language?: string;
  limit?: number;
}
export interface SymbolMatch {
  symbolId: string;
  filePath: string;
  name: string;
  kind: CodeSymbol['kind'];
  signature: string;
  startLine: number;
  endLine: number;
}
export interface SearchSymbolsOutput {
  matches: SymbolMatch[];
}

export interface GrepCodeInput {
  pattern: string;
  glob?: string;
  isRegex?: boolean;
  maxHits?: number;
}
export interface GrepCodeHit {
  filePath: string;
  line: number;
  text: string;
  contextBefore: string[];
  contextAfter: string[];
}
export interface GrepCodeOutput {
  hits: GrepCodeHit[];
  truncated: boolean;
}

export interface ReadFileSkeletonInput {
  filePath: string;
}
export interface ReadFileSkeletonOutput {
  filePath: string;
  lineCount: number;
  importsRaw: string[];
  skeletonText: string;
  fanIn: number;
  fanOut: number;
}

export interface ReadFileLinesInput {
  filePath: string;
  startLine: number;
  endLine: number;
}
export interface ReadFileLinesOutput {
  filePath: string;
  startLine: number;
  endLine: number;
  numberedText: string;
  truncated: boolean;
}

export interface GetDependenciesInput {
  filePath: string;
  depth?: number;
  includeTypeOnly?: boolean;
}
export interface GetDependenciesOutput {
  nodes: string[];
  edges: DependencyEdge[];
}

export interface GetDependentsInput {
  filePath: string;
  depth?: number;
}
export interface GetDependentsOutput {
  direct: string[];
  transitive: Array<{ path: string; hop: number }>;
  totalImpacted: number;
}

export interface FindReferencesInput {
  symbolName: string;
  scopePath?: string;
  limit?: number;
}
export interface FindReferencesOutput {
  definitions: CodeSymbol[];
  usages: Array<{ filePath: string; line: number; snippet: string }>;
}

export interface GetPrescanFindingsInput {
  filePath?: string;
  category?: string;
  minSeverity?: string;
}
export interface GetPrescanFindingsOutput {
  findings: PreScanFinding[];
}

export interface ToolInputMap {
  get_repo_map: GetRepoMapInput;
  list_directory_tree: ListDirectoryTreeInput;
  search_symbols: SearchSymbolsInput;
  grep_code: GrepCodeInput;
  read_file_skeleton: ReadFileSkeletonInput;
  read_file_lines: ReadFileLinesInput;
  get_dependencies: GetDependenciesInput;
  get_dependents: GetDependentsInput;
  find_references: FindReferencesInput;
  get_prescan_findings: GetPrescanFindingsInput;
}

export interface ToolOutputMap {
  get_repo_map: GetRepoMapOutput;
  list_directory_tree: ListDirectoryTreeOutput;
  search_symbols: SearchSymbolsOutput;
  grep_code: GrepCodeOutput;
  read_file_skeleton: ReadFileSkeletonOutput;
  read_file_lines: ReadFileLinesOutput;
  get_dependencies: GetDependenciesOutput;
  get_dependents: GetDependentsOutput;
  find_references: FindReferencesOutput;
  get_prescan_findings: GetPrescanFindingsOutput;
}

export type ToolName = keyof ToolInputMap;

export interface ToolJsonSchemaProperty {
  type: 'string' | 'number' | 'boolean';
  description: string;
  enum?: string[];
}

export interface ToolJsonSchema {
  name: ToolName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, ToolJsonSchemaProperty>;
    required?: string[];
    additionalProperties: false;
  };
}

export const TOOL_JSON_SCHEMAS: Record<ToolName, ToolJsonSchema> = {
  get_repo_map: {
    name: 'get_repo_map',
    description:
      'Returns a compressed, hub-ranked repository map containing exported symbol signatures within a token budget.',
    parameters: {
      type: 'object',
      properties: {
        scopePath: { type: 'string', description: 'Optional POSIX directory prefix to narrow scope.' },
        maxTokens: { type: 'number', description: 'Maximum token budget for the returned map.' },
      },
      additionalProperties: false,
    },
  },
  list_directory_tree: {
    name: 'list_directory_tree',
    description: 'Lists files and directories with language, line count, and hub score metadata.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional POSIX directory prefix.' },
        depth: { type: 'number', description: 'Maximum traversal depth from path.' },
        includeTests: { type: 'boolean', description: 'Include test files when true.' },
      },
      additionalProperties: false,
    },
  },
  search_symbols: {
    name: 'search_symbols',
    description: 'Searches indexed AST symbols by name, signature, or docstring.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query string.' },
        kind: {
          type: 'string',
          description: 'Optional symbol kind filter.',
          enum: [
            'function',
            'method',
            'class',
            'interface',
            'type',
            'enum',
            'struct',
            'component',
            'route',
            'table',
          ],
        },
        language: { type: 'string', description: 'Optional language filter.' },
        limit: { type: 'number', description: 'Maximum matches to return.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  grep_code: {
    name: 'grep_code',
    description: 'Searches indexed source lines using literal text or a validated regular expression.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Literal text or regex pattern.' },
        glob: { type: 'string', description: 'Optional file path glob filter.' },
        isRegex: { type: 'boolean', description: 'Interpret pattern as regex when true.' },
        maxHits: { type: 'number', description: 'Maximum number of matching lines.' },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
  read_file_skeleton: {
    name: 'read_file_skeleton',
    description: 'Reads imports, compact exported signatures, and fan-in/fan-out counts for one file.',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'POSIX repo-relative file path.' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  read_file_lines: {
    name: 'read_file_lines',
    description: 'Reads a bounded, 1-indexed line-numbered slice from a single repository file.',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'POSIX repo-relative file path.' },
        startLine: { type: 'number', description: '1-based inclusive start line.' },
        endLine: { type: 'number', description: '1-based inclusive end line.' },
      },
      required: ['filePath', 'startLine', 'endLine'],
      additionalProperties: false,
    },
  },
  get_dependencies: {
    name: 'get_dependencies',
    description: 'Returns outgoing import dependencies up to the requested hop depth.',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'POSIX repo-relative file path.' },
        depth: { type: 'number', description: 'Maximum BFS traversal depth.' },
        includeTypeOnly: { type: 'boolean', description: 'Include type-only import edges when true.' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  get_dependents: {
    name: 'get_dependents',
    description: 'Returns direct and transitive reverse dependents (blast radius) for a file.',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'POSIX repo-relative file path.' },
        depth: { type: 'number', description: 'Maximum reverse BFS hop depth.' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  find_references: {
    name: 'find_references',
    description: 'Finds AST definitions and cross-file usages of a symbol name.',
    parameters: {
      type: 'object',
      properties: {
        symbolName: { type: 'string', description: 'Exact symbol identifier to search for.' },
        scopePath: { type: 'string', description: 'Optional POSIX directory prefix.' },
        limit: { type: 'number', description: 'Maximum usage hits to return.' },
      },
      required: ['symbolName'],
      additionalProperties: false,
    },
  },
  get_prescan_findings: {
    name: 'get_prescan_findings',
    description: 'Queries deterministic Stage 1 pre-scan findings filtered by file, category, or severity.',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Optional POSIX repo-relative file path.' },
        category: {
          type: 'string',
          description: 'Optional finding category filter.',
          enum: ['security', 'bug', 'performance', 'architecture'],
        },
        minSeverity: {
          type: 'string',
          description: 'Minimum severity threshold.',
          enum: ['critical', 'high', 'medium', 'low', 'info'],
        },
      },
      additionalProperties: false,
    },
  },
};

// === Grounding Verifier Types (Blueprint Section 4) ===

export type CitationStatus = 'verified' | 'repaired' | 'unverified';

export interface VerifiedCitation {
  raw: string;
  label: string;
  filePath: string;
  originalFilePath?: string;
  startLine: number;
  endLine: number;
  symbolName?: string;
  status: CitationStatus;
  reason?: string;
}

export interface CitationHealthSummary {
  total: number;
  verified: number;
  repaired: number;
  unverified: number;
  citations: VerifiedCitation[];
}

// === Unified Strict JSON Action Envelope ===

export interface AgentToolCall<T extends ToolName = ToolName> {
  name: T;
  args: ToolInputMap[T];
}

export interface AgentActionEnvelope {
  checklist?: string[];
  tool?: {
    name: ToolName;
    args: Record<string, unknown>;
  };
  finalAnswer?: string;
}
