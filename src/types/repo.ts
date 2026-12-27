export interface RepoIndex {
  repoId: string;
  name: string;
  rootFingerprint: string; // Fast hash of file paths + sizes + mtimes
  indexedAt: number;
  totalFiles: number;
  totalLines: number;
  languageCounts: Record<string, number>;
  frameworksDetected: string[]; // e.g. ["React", "Vite", "FastAPI"]
  files: Record<string, IndexedFile>;
  symbols: Record<string, CodeSymbol>;
  edges: DependencyEdge[];
  circularCycles: CircularCycle[];
  subsystems: SubsystemCluster[];
  preScanFindings: PreScanFinding[];
  externalDeps: string[];
}

export interface IndexedFile {
  path: string; // POSIX-normalized repo-relative path
  language: string;
  sizeBytes: number;
  lineCount: number;
  sha256: string;
  isTestFile: boolean;
  isEntryPoint: boolean;
  symbolIds: string[];
  exportNames: string[];
  importsRaw: string[];
  fanIn: number; // How many internal files import this file
  fanOut: number; // How many internal files this file imports
  hubScore: number; // Normalized centrality score (0..1)
  maxFunctionComplexity: number;
  skeletonText: string; // Compact signatures + exports + docstrings
}

export interface CodeSymbol {
  id: string; // "<path>::<name>::<startLine>"
  filePath: string;
  name: string;
  kind:
    | 'function'
    | 'method'
    | 'class'
    | 'interface'
    | 'type'
    | 'enum'
    | 'struct'
    | 'component'
    | 'route'
    | 'table';
  signature: string;
  docstring?: string;
  exported: boolean;
  startLine: number;
  endLine: number;
  cyclomaticComplexity: number;
  parentSymbolId?: string;
}

export interface DependencyEdge {
  fromPath: string;
  toPath: string;
  importedSymbols: string[];
  isTypeOnly: boolean;
  isCircularMember: boolean;
}

export interface CircularCycle {
  id: string;
  paths: string[]; // Ordered loop e.g. ["a.ts", "b.ts", "c.ts", "a.ts"]
  runtimeCycle: boolean; // False if breakable via type-only imports
}

export interface PreScanFinding {
  id: string;
  ruleId: string; // e.g. "SEC-002", "ARCH-001"
  category: 'security' | 'bug' | 'performance' | 'architecture';
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  filePath: string;
  symbolId?: string;
  startLine: number;
  endLine: number;
  snippet: string;
  message: string;
  triageStatus: 'pending' | 'confirmed' | 'needs_review' | 'false_positive';
  llmExplanation?: string;
  suggestedPatchDiff?: string;
  userState?: 'open' | 'reviewed' | 'dismissed';
}

export interface SubsystemCluster {
  id: string;
  label: string; // e.g. "API Routes", "Core Engine", "UI Views"
  role: 'ui' | 'api' | 'service' | 'core' | 'storage' | 'config' | 'utils' | 'tests';
  filePaths: string[];
  internalEdgeCount: number;
  outboundClusterIds: string[];
}
