import { runDeterministicPreScan, type AuditRuleConfig } from '@/engine/audit/prescan';
import { enrichRepoGraph, type OnboardingRankEntry } from '@/engine/graph';
import {
  computeIncrementalDiff,
  computeRootFingerprint,
  filterRepoFiles,
  type IncrementalFileDiff,
  type IngestionFilterOptions,
} from '@/engine/ingestion';
import { parseRepositoryFiles } from '@/engine/parser';
import { RepoSearchIndex } from '@/engine/search';
import { ReadOnlyToolExecutor } from '@/engine/tools';
import type { WasmLoadOptions } from '@/engine/wasm/loader';
import type {
  AnalysisIndexRequest,
  AnalysisProgressEvent,
  AnalysisToolRequest,
  CodeSymbol,
  ContextBudgetProfile,
  RepoIndex,
  ToolName,
  ToolOutputMap,
} from '@/types';
import type {
  AnalysisIndexOutcome,
  AnalysisPipelineAdapter,
  AnalysisPipelineContext,
} from '@/workers/workerRuntime';

export interface Phase1PipelineOptions {
  /** Default WASM asset loading options (e.g. `wasmDirPath` in Node tests or `baseUrl`). */
  wasmOptions?: WasmLoadOptions;
  /** Optional ingestion filtering overrides applied prior to hashing and parsing. */
  filterOptions?: IngestionFilterOptions;
  /** Optional context budget profile enforced by `ReadOnlyToolExecutor`. */
  budget?: ContextBudgetProfile;
  /** Optional custom audit rule overrides passed to Stage 1 deterministic pre-scan. */
  auditRuleConfig?: Partial<AuditRuleConfig>;
}

export interface EndToEndIndexResult extends AnalysisIndexOutcome {
  fileContents: Record<string, string>;
  searchIndex: RepoSearchIndex;
  executor: ReadOnlyToolExecutor;
  onboardingRank: OnboardingRankEntry[];
  durationMs: number;
}

interface RepoPipelineState {
  index: RepoIndex;
  fileContents: Record<string, string>;
  searchIndex: RepoSearchIndex;
  executor: ReadOnlyToolExecutor;
  onboardingRank: OnboardingRankEntry[];
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Analysis cancelled', 'AbortError');
  }
}

function resolveWasmOptions(
  defaultOptions?: WasmLoadOptions,
  requestBaseUrl?: string,
): WasmLoadOptions | undefined {
  const merged: WasmLoadOptions = {};
  if (defaultOptions?.baseUrl !== undefined) {
    merged.baseUrl = defaultOptions.baseUrl;
  }
  if (requestBaseUrl !== undefined) {
    merged.baseUrl = requestBaseUrl;
  }
  if (defaultOptions?.wasmDirPath !== undefined) {
    merged.wasmDirPath = defaultOptions.wasmDirPath;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function groupSymbolsByFile(symbols: Record<string, CodeSymbol>): Map<string, CodeSymbol[]> {
  const byFile = new Map<string, CodeSymbol[]>();
  for (const symbol of Object.values(symbols)) {
    const existing = byFile.get(symbol.filePath);
    if (existing) {
      existing.push(symbol);
    } else {
      byFile.set(symbol.filePath, [symbol]);
    }
  }
  return byFile;
}

function createIndexNotReadyError(repoId: string): Error & { code: 'INDEX_NOT_READY' } {
  const error = new Error(`Index not ready for repo "${repoId}"`) as Error & {
    code: 'INDEX_NOT_READY';
  };
  error.code = 'INDEX_NOT_READY';
  return error;
}

async function runPhase1Index(
  request: AnalysisIndexRequest,
  options: Phase1PipelineOptions,
  context: Partial<AnalysisPipelineContext>,
  existingState?: RepoPipelineState,
): Promise<RepoPipelineState & { reparsedFiles: number; reusedFiles: number; durationMs: number }> {
  const startedAt = nowMs();
  const { signal, emitProgress } = context;
  const emit = (
    stage: AnalysisProgressEvent['stage'],
    completed: number,
    total: number,
    currentFile?: string,
  ) => {
    if (signal?.aborted) {
      return;
    }
    emitProgress?.(stage, completed, total, currentFile);
  };

  throwIfAborted(signal);
  emit('filtering', 0, request.files.length);

  const mergedFilterOptions: IngestionFilterOptions | undefined =
    options.filterOptions || request.filterOptions
      ? {
          ...options.filterOptions,
          ...request.filterOptions,
        }
      : undefined;
  const filtered = filterRepoFiles(request.files, mergedFilterOptions);
  const includedFiles = filtered.includedFiles;
  const fileContents: Record<string, string> = {};
  for (const file of includedFiles) {
    fileContents[file.path] = file.content;
  }
  emit('filtering', includedFiles.length, request.files.length);

  throwIfAborted(signal);
  const rootFingerprint = await computeRootFingerprint(includedFiles);

  let diff: IncrementalFileDiff | undefined;
  let unchangedShas: Record<string, string> | undefined;
  let fileShas: Record<string, string> | undefined;

  if (request.previousIndex) {
    diff = await computeIncrementalDiff(includedFiles, request.previousIndex);
    unchangedShas = {};
    fileShas = {};
    for (const file of diff.unchanged) {
      const prevFile = request.previousIndex.files[file.path];
      if (prevFile) {
        unchangedShas[file.path] = prevFile.sha256;
        fileShas[file.path] = prevFile.sha256;
      }
    }
  }

  throwIfAborted(signal);
  const wasmOptions = resolveWasmOptions(options.wasmOptions, request.wasmBaseUrl);
  const parsed = await parseRepositoryFiles(includedFiles, {
    ...(request.previousIndex !== undefined ? { previousIndex: request.previousIndex } : {}),
    ...(unchangedShas !== undefined ? { unchangedShas } : {}),
    ...(fileShas !== undefined ? { fileShas } : {}),
    ...(wasmOptions !== undefined ? { wasmOptions } : {}),
    ...(signal !== undefined ? { signal } : {}),
    onProgress(progress) {
      // Pipeline owns filtering and final done milestones so stage transitions stay monotonic.
      if (progress.stage === 'wasm_load' || progress.stage === 'parsing') {
        emit(progress.stage, progress.completed, progress.total, progress.currentFile);
      }
    },
  });

  throwIfAborted(signal);
  emit('graph', 0, 1);
  const enriched = enrichRepoGraph(parsed.files, parsed.edges);
  emit('graph', 1, 1);

  const totalFiles = Object.keys(enriched.files).length;
  let totalLines = 0;
  for (const file of Object.values(enriched.files)) {
    totalLines += file.lineCount;
  }

  const index: RepoIndex = {
    repoId: request.repoId,
    name: request.name,
    rootFingerprint,
    indexedAt: Date.now(),
    totalFiles,
    totalLines,
    languageCounts: parsed.languageCounts,
    frameworksDetected: parsed.frameworksDetected,
    files: enriched.files,
    symbols: parsed.symbols,
    edges: enriched.edges,
    circularCycles: enriched.circularCycles,
    subsystems: enriched.subsystems,
    preScanFindings: [],
    externalDeps: parsed.externalDeps,
  };

  throwIfAborted(signal);
  emit('prescan', 0, 1);
  // Run Stage 1 deterministic pre-scan against the enriched draft index so cross-file rules
  // (cycles, unused exports, orphan modules) stay accurate on full and incremental runs.
  index.preScanFindings = runDeterministicPreScan(index, fileContents, options.auditRuleConfig);
  emit('prescan', 1, 1);

  throwIfAborted(signal);
  emit('search_index', 0, totalFiles);

  const canUpdateIncrementally =
    Boolean(existingState) &&
    Boolean(diff) &&
    request.previousIndex !== undefined &&
    existingState?.index.rootFingerprint === request.previousIndex.rootFingerprint &&
    existingState?.index.indexedAt === request.previousIndex.indexedAt;

  let searchIndex: RepoSearchIndex;
  if (canUpdateIncrementally && existingState && diff) {
    searchIndex = existingState.searchIndex;
    for (const removedPath of diff.removed) {
      searchIndex.removeFile(removedPath);
    }
    const touchedFiles = [...diff.added, ...diff.modified];
    if (touchedFiles.length > 0) {
      const symbolsByFile = groupSymbolsByFile(index.symbols);
      for (const file of touchedFiles) {
        const indexedFile = index.files[file.path];
        if (indexedFile) {
          searchIndex.upsertFile(indexedFile, symbolsByFile.get(file.path) ?? []);
        }
      }
    }
  } else {
    searchIndex = new RepoSearchIndex();
    searchIndex.indexRepository(index.files, index.symbols);
  }
  emit('search_index', totalFiles, totalFiles);

  const executor = new ReadOnlyToolExecutor({
    index,
    fileContents,
    ...(options.budget !== undefined ? { budget: options.budget } : {}),
    searchSymbolsDelegate: (input) => searchIndex.searchSymbols(input),
  });

  emit('done', totalFiles, totalFiles);

  return {
    index,
    fileContents,
    searchIndex,
    executor,
    onboardingRank: enriched.onboardingRank,
    reparsedFiles: parsed.reparsedFiles,
    reusedFiles: parsed.reusedFiles,
    durationMs: Math.max(0, Math.round(nowMs() - startedAt)),
  };
}

const MAX_CACHED_WORKER_REPOS = 3;

function isEphemeralSnapshotRepoId(repoId: string): boolean {
  return repoId.startsWith('snapshot:');
}

/**
 * Creates the unified Phase 1 `AnalysisPipelineAdapter` composing ingestion filtering,
 * incremental SHA-256 diffing, lazy WASM AST parsing, graph enrichment, Orama search,
 * and the 10 read-only agent tools.
 */
export function createPhase1Pipeline(
  options: Phase1PipelineOptions = {},
): AnalysisPipelineAdapter {
  const repoStates = new Map<string, RepoPipelineState>();

  function setRepoStateBounded(repoId: string, state: RepoPipelineState): void {
    if (isEphemeralSnapshotRepoId(repoId)) {
      return;
    }
    if (repoStates.has(repoId)) {
      repoStates.delete(repoId);
    }
    repoStates.set(repoId, state);
    while (repoStates.size > MAX_CACHED_WORKER_REPOS) {
      const oldestKey = repoStates.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      repoStates.delete(oldestKey);
    }
  }

  return {
    async indexRepo(
      request: AnalysisIndexRequest,
      context: AnalysisPipelineContext,
    ): Promise<AnalysisIndexOutcome> {
      const existingState = isEphemeralSnapshotRepoId(request.repoId)
        ? undefined
        : repoStates.get(request.repoId);
      const outcome = await runPhase1Index(request, options, context, existingState);
      setRepoStateBounded(request.repoId, {
        index: outcome.index,
        fileContents: outcome.fileContents,
        searchIndex: outcome.searchIndex,
        executor: outcome.executor,
        onboardingRank: outcome.onboardingRank,
      });
      return {
        index: outcome.index,
        reparsedFiles: outcome.reparsedFiles,
        reusedFiles: outcome.reusedFiles,
      };
    },

    async runTool<T extends ToolName>(
      request: AnalysisToolRequest<T>,
      context: AnalysisPipelineContext,
    ): Promise<ToolOutputMap[T]> {
      const state = repoStates.get(request.repoId);
      if (!state) {
        throw createIndexNotReadyError(request.repoId);
      }
      // Refresh LRU recency on active tool usage
      repoStates.delete(request.repoId);
      repoStates.set(request.repoId, state);
      throwIfAborted(context.signal);
      const result = await state.executor.executeTool(request.tool, request.args);
      throwIfAborted(context.signal);
      return result.output;
    },
  };
}

/**
 * Direct non-worker Phase 1 indexing helper for Node tests and programmatic callers.
 */
export async function indexRepositoryEndToEnd(
  request: AnalysisIndexRequest,
  options: Phase1PipelineOptions = {},
  context: Partial<AnalysisPipelineContext> = {},
): Promise<EndToEndIndexResult> {
  return runPhase1Index(request, options, context);
}
