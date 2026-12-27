import type {
  CodeSymbol,
  ContextBudgetProfile,
  DependencyEdge,
  PreScanFinding,
  RepoIndex,
  RuntimeMode,
} from '@/types';
import type { LlmChatProvider } from '@/engine/llm';
import type { ReadOnlyToolExecutor } from '@/engine/tools';

export type LlmTriageDecision = 'confirmed' | 'needs_review' | 'false_positive';

export type LocalTriageDecision = 'confirmed' | 'false_positive' | 'deferred' | 'reviewed';

export interface FindingCallerContext {
  finding: PreScanFinding;
  enclosingSymbol?: CodeSymbol;
  codeContext: string;
  callers: string[];
  symbolUsages: Array<{ filePath: string; line: number; snippet: string }>;
  isTestFile: boolean;
  fanIn: number;
  fanOut: number;
  hubScore: number;
}

export interface TriageLlmPayload {
  status: LlmTriageDecision;
  confidence: number;
  explanation: string;
  suggestedPatchDiff?: string;
}

export interface TriageFindingMetadata {
  confidence: number;
  groundingVerified: number;
  groundingRepaired: number;
  groundingUnverified: number;
  patchTargetVerified: boolean;
  mergedCount: number;
  isTestFile: boolean;
}

export interface AuditTriageProgress {
  stage: 'rank' | 'stage2_triage' | 'stage3_verify' | 'complete';
  completed: number;
  total: number;
  currentFindingId?: string;
  message: string;
}

export interface AuditTriageSummary {
  totalInput: number;
  triagedCount: number;
  confirmed: number;
  needsReview: number;
  falsePositive: number;
  pending: number;
  deduplicatedCount: number;
  unverifiedCitations: number;
  aborted: boolean;
}

export interface RunMultiStageAuditTriageParams {
  findings: readonly PreScanFinding[];
  index: RepoIndex;
  fileContents: Record<string, string>;
  toolExecutor: ReadOnlyToolExecutor;
  llmProvider: LlmChatProvider;
  model: string;
  mode: RuntimeMode;
  budgetOverrides?: Partial<ContextBudgetProfile>;
  signal?: AbortSignal;
  onProgress?: (progress: AuditTriageProgress) => void;
}

export interface AuditTriageResult {
  findings: PreScanFinding[];
  summary: AuditTriageSummary;
  metadataByFindingId: Record<string, TriageFindingMetadata>;
}

export interface LocalTriageEntry {
  key: string;
  repoId: string;
  ruleId: string;
  filePath: string;
  decision: LocalTriageDecision;
  note?: string;
  updatedAt: number;
}

export type SaveLocalTriageInput = Omit<LocalTriageEntry, 'updatedAt'> & {
  updatedAt?: number;
};

export interface CycleBreakerAdvice {
  cycleId: string;
  cyclePaths: string[];
  weakestEdge: DependencyEdge;
  neutralModulePath: string;
  extractedSymbols: string[];
  rationale: string;
  suggestedPatchDiff: string;
  hubScore: number;
  blastRadius: number;
}

export interface ProposedSplitModule {
  targetPath: string;
  groupLabel: string;
  symbols: string[];
  rationale: string;
}

export interface GodFileSplitAdvice {
  filePath: string;
  lineCount: number;
  exportCount: number;
  fanIn: number;
  fanOut: number;
  hubScore: number;
  maxFunctionComplexity: number;
  blastRadius: number;
  reasons: string[];
  proposedModules: ProposedSplitModule[];
}

export type RefactoringTier = 'quick_win' | 'targeted_split' | 'structural';

export interface RefactoringRoadmapItem {
  id: string;
  tier: RefactoringTier;
  effort: 'low' | 'medium' | 'high';
  title: string;
  summary: string;
  filePaths: string[];
  symbolNames: string[];
  ruleId?: string;
  hubScore: number;
  blastRadius: number;
  impactScore: number;
  suggestedPatchDiff?: string;
}
