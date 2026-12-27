export {
  parseUnifiedGitDiff,
  type DiffLineSpan,
  type GitDiffChangeType,
  type ParsedAddedLine,
  type ParsedGitDiffFile,
  type ParsedGitDiffHunk,
  type ParsedRemovedLine,
} from './gitDiffParser';
export {
  analyzeGitDiffImpact,
  analyzeSnapshotComparison,
  buildSampleGitDiffForRepo,
  type FileCouplingDelta,
  type SnapshotComparisonReport,
  type SnapshotComparisonSummary,
  type SymbolDelta,
} from './diffImpactAnalyzer';
