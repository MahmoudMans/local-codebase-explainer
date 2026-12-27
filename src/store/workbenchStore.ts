import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { SnapshotIndexResult } from '@/components/diff';
import type { HighlightedLineRange } from '@/components/editor';
import type { ConfirmIndexPayload, IngestionProgress } from '@/components/ingestion';
import type { CenterZoneTab, LeftZoneTab, ThemeMode } from '@/components/layout';
import { pushToast } from '@/components/toast';
import {
  buildSelectionPrompt,
  deleteAgentThread,
  listRepoThreads,
  purgeAllAgentThreads,
  runVerifyAndExplainAgent,
  saveAgentThread,
  type AgentPreset,
  type AgentPresetId,
  type AgentThread,
  type AgentTraceStep,
  type AgentTurn,
  type CodeSelectionRequest,
} from '@/engine/agent';
import {
  createDefaultAuditRuleConfig,
  loadAuditRuleConfig,
  mergeAuditRuleConfig,
  purgeAllAuditRuleConfigs,
  runDeterministicPreScan,
  saveAuditRuleConfig,
  type AuditRuleConfig,
} from '@/engine/audit/prescan';
import {
  applyTriageToFindings,
  buildFindingTriageKey,
  loadRepoTriageEntries,
  purgeAllTriageEntries,
  runMultiStageAuditTriage,
  saveFindingTriage,
  type AuditTriageProgress,
  type AuditTriageSummary,
  type LocalTriageDecision,
  type LocalTriageEntry,
  type TriageFindingMetadata,
} from '@/engine/audit/triage';
import { computeReverseBlastRadius } from '@/engine/graph';
import {
  ingestDirectoryHandle,
  ingestSampleRepo,
  type IngestedRepo,
  type IngestionFilterOptions,
  type ReadOnlyDirectoryHandle,
} from '@/engine/ingestion';
import {
  DEFAULT_OLLAMA_BASE_URL,
  OllamaClient,
  buildCorsCommands,
  validateLoopbackOllamaUrl,
  type LlmChatProvider,
  type OllamaDiagnostics,
} from '@/engine/llm';
import {
  DEFAULT_WEBLLM_MODEL_ID,
  checkWebGpuSupport,
  clampBudgetControls,
  createDefaultBudgetControls,
  createRoleAwareProvider,
  createWebLLMClient,
  toContextBudgetProfile,
  type DualModelRoutingConfig,
  type UserBudgetControls,
  type WebGpuSupportStatus,
  type WebLLMClient,
  type WebLLMClientStatus,
  type WebLLMProgressReport,
} from '@/engine/llm/webllm';
import { ReadOnlyToolExecutor } from '@/engine/tools';
import { MINI_API_REPLAY_SNAPSHOT } from '@/samples/miniApiReplaySnapshot';
import {
  listCachedRepos,
  loadRepoCache,
  purgeAllRepoCaches,
  saveRepoCache,
  type CachedRepoSummary,
} from '@/storage';
import type {
  AnalysisIndexFilterOptions,
  CitationHealthSummary,
  CodeSymbol,
  ContextBudgetProfile,
  DiagramArtifact,
  FindReferencesOutput,
  GetDependentsOutput,
  PreScanFinding,
  RawRepoFile,
  ReplaySnapshot,
  RepoIndex,
  RuntimeMode,
  VerifiedCitation,
} from '@/types';
import { createAnalysisClient, type AnalysisClient } from '@/workers/analysisClient';

const THEME_STORAGE_KEY = 'ce-theme';
const LAST_ACTIVE_REPO_STORAGE_KEY = 'ce-last-active-repo-id';
const OLLAMA_URL_STORAGE_KEY = 'ce-ollama-url';
const MAX_CITATION_HISTORY = 50;

function readLoopbackOllamaBaseUrl(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(OLLAMA_URL_STORAGE_KEY);
      if (saved && saved.trim().length > 0) {
        return validateLoopbackOllamaUrl(saved);
      }
    }
  } catch {
    // Reject non-loopback or malformed overrides and fall back to default localhost:11434.
  }
  return DEFAULT_OLLAMA_BASE_URL;
}

export interface WorkbenchStoreOptions {
  analysisClient?: AnalysisClient;
  ollamaClient?: OllamaClient;
  webllmClient?: WebLLMClient;
  initialTheme?: ThemeMode;
}

export interface WorkbenchState {
  // Theme
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;

  // Runtime Mode & Ollama Diagnostics
  mode: RuntimeMode;
  selectedModel: string | null;
  diagnostics: OllamaDiagnostics;
  isBenchmarking: boolean;
  llmProvider: LlmChatProvider;
  setMode: (mode: RuntimeMode) => void;
  setSelectedModel: (model: string | null) => void;
  probeOllama: () => Promise<void>;
  runOllamaBenchmark: (modelName?: string) => Promise<void>;

  // Mode B WebLLM State (US-3.05)
  webllmClient: WebLLMClient;
  webllmStatus: WebLLMClientStatus;
  webllmLoadedModelId: string | null;
  webllmSelectedModelId: string;
  webllmOptedIn: boolean;
  webllmProgress: WebLLMProgressReport | null;
  webllmError: string | null;
  webGpuSupport: WebGpuSupportStatus | null;
  isCheckingWebGpu: boolean;
  setWebllmSelectedModelId: (modelId: string) => void;
  setWebllmOptedIn: (optedIn: boolean) => void;
  checkWebGpu: () => Promise<void>;
  loadWebLLMModel: (modelId: string) => Promise<void>;
  unloadWebLLMModel: () => Promise<void>;

  // Dual-Model Routing (US-3.41) & Context Budgets (US-3.42)
  dualModelRouting: DualModelRoutingConfig;
  setDualModelRouting: (partial: Partial<DualModelRoutingConfig>) => void;
  budgetControls: UserBudgetControls;
  lastTokenUsage: number;
  updateBudgetControls: (partial: Partial<UserBudgetControls>) => void;
  resetBudgetControls: () => void;

  // Phase 3 Modals, Replay Mode & Snapshot Indexing
  settingsOpen: boolean;
  exportModalOpen: boolean;
  commandPaletteOpen: boolean;
  replayModeOpen: boolean;
  activeReplaySnapshot: ReplaySnapshot;
  setSettingsOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setReplayModeOpen: (open: boolean) => void;
  openReplayWithSnapshot: (snapshot: ReplaySnapshot) => void;
  indexSnapshotPayload: (payload: IngestedRepo) => Promise<SnapshotIndexResult>;

  // Repository & Cache State
  repoIndex: RepoIndex | null;
  fileContents: Record<string, string>;
  cachedRepos: CachedRepoSummary[];
  activeDirectoryHandle: ReadOnlyDirectoryHandle | null;
  isIndexing: boolean;
  indexingProgress: IngestionProgress | null;
  indexingError: string | null;
  ingestionModalOpen: boolean;
  diagnosticsOpen: boolean;
  setIngestionModalOpen: (open: boolean) => void;
  setDiagnosticsOpen: (open: boolean) => void;
  hydrateCachedRepos: () => Promise<void>;
  indexPayload: (payload: ConfirmIndexPayload) => Promise<void>;
  loadSampleRepoById: (sampleId: string) => Promise<void>;
  switchCachedRepo: (repoId: string) => Promise<void>;
  resyncActiveFolder: () => Promise<void>;
  purgeAllCaches: () => Promise<void>;

  // Navigation & Editor State
  selectedFilePath: string | null;
  highlightedRange: HighlightedLineRange | null;
  scrollToLine: number | null;
  citationHistory: VerifiedCitation[];
  citationHistoryIndex: number;
  blastRadiusResult: GetDependentsOutput | null;
  blastTargetPath: string | null;
  highlightedTreePaths: Set<string>;
  callerResults: Record<string, FindReferencesOutput | undefined>;
  loadingCallersFor: string | null;
  callerErrors: Record<string, string | undefined>;
  leftTab: LeftZoneTab;
  centerTab: CenterZoneTab;
  setLeftTab: (tab: LeftZoneTab) => void;
  setCenterTab: (tab: CenterZoneTab) => void;
  selectFile: (path: string) => void;
  jumpToCitation: (citation: VerifiedCitation) => void;
  jumpToLocation: (filePath: string, startLine: number, endLine?: number) => void;
  navigateCitationBack: () => void;
  navigateCitationForward: () => void;
  navigateCitationHistory: (direction: 'back' | 'forward') => void;
  runBlastRadius: (filePath: string) => Promise<void>;
  setBlastRadiusResult: (targetPath: string, result: GetDependentsOutput) => void;
  clearBlastRadius: () => void;
  setHighlightedTreePaths: (paths: Iterable<string>) => void;
  findCallersForSymbol: (symbol: CodeSymbol) => Promise<void>;

  // Onboarding Tour State
  onboardingStepIndex: number;
  onboardingCompletedPaths: string[];
  onboardingBannerActive: boolean;
  setOnboardingStepIndex: (index: number) => void;
  toggleOnboardingStepCompleted: (filePath: string) => void;
  setOnboardingBannerActive: (active: boolean) => void;
  dismissOnboardingBanner: () => void;

  // Diagram Focus Sync State
  diagramFocusPath: string | null;
  diagramFocusHops: 1 | 2 | 3;
  diagramPreferredKind: DiagramArtifact['kind'];
  diagramSequenceEntryPath: string | null;
  diagramFocusSyncKey: number;
  openDiagramWithFocus: (filePath: string, hops?: 1 | 2 | 3) => void;
  openSequenceDiagramForFile: (filePath: string) => void;

  // Audit Rules & Multi-Stage Triage State
  auditRuleConfig: AuditRuleConfig;
  localTriageEntries: LocalTriageEntry[];
  auditTriageMetadata: Record<string, TriageFindingMetadata>;
  isAuditTriageRunning: boolean;
  auditTriageProgress: AuditTriageProgress | null;
  auditTriageSummary: AuditTriageSummary | null;
  auditTriageError: string | null;
  updateAuditRuleConfig: (nextConfig: AuditRuleConfig) => Promise<void>;
  resetAuditRuleConfig: () => Promise<void>;
  saveLocalTriage: (
    finding: PreScanFinding,
    decision: LocalTriageDecision,
    note?: string,
  ) => Promise<void>;
  runAuditTriage: () => Promise<void>;
  stopAuditTriage: () => void;

  // Agent Workbench State
  threads: AgentThread[];
  activeThreadId: string | null;
  scopePath: string | null;
  isAgentRunning: boolean;
  liveChecklist: string[];
  liveTraceSteps: AgentTraceStep[];
  liveStreamingContent: string;
  liveCitationHealth: CitationHealthSummary | null;
  liveStreamingTurnId: string | null;
  createThread: () => AgentThread | null;
  selectThread: (threadId: string) => void;
  deleteThread: (threadId: string) => Promise<void>;
  setScopePath: (path: string | null) => void;
  sendQuestion: (question: string, presetId?: AgentPresetId | string) => Promise<void>;
  runPreset: (preset: AgentPreset) => Promise<void>;
  runSelectionAction: (req: CodeSelectionRequest) => Promise<void>;
  stopAgentGeneration: () => void;

  // Cleanup
  dispose: () => void;
}

export type WorkbenchStore = UseBoundStore<StoreApi<WorkbenchState>>;

function readInitialTheme(override?: ThemeMode): ThemeMode {
  if (override) {
    return override;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') {
        return saved;
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return 'dark';
}

export function applyThemeClass(theme: ThemeMode): void {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  const root = document.documentElement;
  const shouldBeDark = theme === 'dark';
  if (root.classList.contains('dark') === shouldBeDark) {
    return;
  }
  root.classList.add('ce-theme-switching');
  root.classList.toggle('dark', shouldBeDark);
  // Flush computed styles across the document while transitions are suppressed so
  // transitioning buttons/tabs snap straight to the new theme with zero contrast flash.
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    void window.getComputedStyle(root).color;
    void document.body?.offsetHeight;
  }
  root.classList.remove('ce-theme-switching');
}

function applyThemeToDom(theme: ThemeMode): void {
  applyThemeClass(theme);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

function readLastActiveRepoId(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const value = localStorage.getItem(LAST_ACTIVE_REPO_STORAGE_KEY);
      return value && value.trim().length > 0 ? value : null;
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return null;
}

function writeLastActiveRepoId(repoId: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (repoId) {
        localStorage.setItem(LAST_ACTIVE_REPO_STORAGE_KEY, repoId);
      } else {
        localStorage.removeItem(LAST_ACTIVE_REPO_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

function createInitialDiagnostics(baseUrl = DEFAULT_OLLAMA_BASE_URL): OllamaDiagnostics {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:5173';
  const isHttpsOrigin = origin.startsWith('https://');
  return {
    status: 'not_running',
    baseUrl,
    origin,
    isHttpsOrigin,
    models: [],
    runningModels: [],
    corsCommands: buildCorsCommands(origin),
  };
}

function pickDefaultFile(index: RepoIndex): string | null {
  const paths = Object.keys(index.files).sort();
  if (paths.length === 0) {
    return null;
  }
  const rankedEntry = paths
    .map((p) => index.files[p])
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .sort((a, b) => {
      if (a.isEntryPoint !== b.isEntryPoint) {
        return a.isEntryPoint ? -1 : 1;
      }
      if (b.hubScore !== a.hubScore) {
        return b.hubScore - a.hubScore;
      }
      return a.path.localeCompare(b.path);
    });
  return rankedEntry[0]?.path ?? paths[0] ?? null;
}

function buildFileContentsMap(files: readonly RawRepoFile[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const file of files) {
    map[file.path] = file.content;
  }
  return map;
}

function serializeBudgetKey(budget?: ContextBudgetProfile): string {
  if (!budget) {
    return 'default';
  }
  return `${budget.maxSteps}:${budget.maxEvidenceTokens}:${budget.maxLinesPerRead}:${budget.repoMapMaxTokens}`;
}

function pickWorkerFilterOptions(
  filterOptions?: ConfirmIndexPayload['filterOptions'],
): AnalysisIndexFilterOptions | undefined {
  if (!filterOptions) {
    return undefined;
  }
  const normalized: AnalysisIndexFilterOptions = {};
  if (filterOptions.skipTests !== undefined) {
    normalized.skipTests = filterOptions.skipTests;
  }
  if (filterOptions.skipGenerated !== undefined) {
    normalized.skipGenerated = filterOptions.skipGenerated;
  }
  if (filterOptions.maxFileSizeKb !== undefined) {
    normalized.maxFileSizeKb = filterOptions.maxFileSizeKb;
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function stripGitignoreFromFilterOptions(
  options?: IngestionFilterOptions,
): IngestionFilterOptions {
  if (!options) {
    return { skipTests: false, skipGenerated: false };
  }
  const normalized: IngestionFilterOptions = {};
  if (options.skipTests !== undefined) {
    normalized.skipTests = options.skipTests;
  }
  if (options.skipGenerated !== undefined) {
    normalized.skipGenerated = options.skipGenerated;
  }
  if (options.maxFileSizeKb !== undefined) {
    normalized.maxFileSizeKb = options.maxFileSizeKb;
  }
  if (options.selectedPackages !== undefined) {
    normalized.selectedPackages = [...options.selectedPackages];
  }
  if (options.excludedPaths !== undefined) {
    normalized.excludedPaths = [...options.excludedPaths];
  }
  return normalized;
}

function createId(prefix: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${suffix}`;
}

function truncateTitle(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= 48) {
    return trimmed || 'New thread';
  }
  return `${trimmed.slice(0, 45).trimEnd()}…`;
}

export function createWorkbenchStore(options: WorkbenchStoreOptions = {}): WorkbenchStore {
  let analysisClient = options.analysisClient ?? createAnalysisClient();
  const ownsAnalysisClient = !options.analysisClient;
  const ollamaClient =
    options.ollamaClient ?? new OllamaClient({ baseUrl: readLoopbackOllamaBaseUrl() });
  const webllmClient = options.webllmClient ?? createWebLLMClient();

  let activeAgentAbort: AbortController | null = null;
  let activeTriageAbort: AbortController | null = null;
  let activeIndexAbort: AbortController | null = null;
  let workerIndexedRepoId: string | null = null;
  const savedRepoFilterOptions = new Map<string, IngestionFilterOptions>();
  let localExecutorCache: {
    repoId: string;
    indexedAt: number;
    budgetKey: string;
    workerBacked: boolean;
    executor: ReadOnlyToolExecutor;
  } | null = null;

  const initialTheme = readInitialTheme(options.initialTheme);
  applyThemeToDom(initialTheme);

  function getOrCreateLocalExecutor(
    index: RepoIndex,
    fileContents: Record<string, string>,
    budget?: ContextBudgetProfile,
  ): ReadOnlyToolExecutor {
    const budgetKey = serializeBudgetKey(budget);
    const workerBacked = workerIndexedRepoId === index.repoId;
    if (
      localExecutorCache &&
      localExecutorCache.repoId === index.repoId &&
      localExecutorCache.indexedAt === index.indexedAt &&
      localExecutorCache.budgetKey === budgetKey &&
      localExecutorCache.workerBacked === workerBacked
    ) {
      return localExecutorCache.executor;
    }

    // Keep @orama/orama strictly inside Worker 1: delegate search_symbols over Worker 1 RPC
    // when indexed in Worker 1, falling back to ReadOnlyToolExecutor's lightweight in-memory scorer.
    const fallbackExecutor = new ReadOnlyToolExecutor({
      index,
      fileContents,
      ...(budget ? { budget } : {}),
    });

    const executor = workerBacked
      ? new ReadOnlyToolExecutor({
          index,
          fileContents,
          ...(budget ? { budget } : {}),
          searchSymbolsDelegate: async (input) => {
            try {
              const output = await analysisClient.runTool(index.repoId, 'search_symbols', input);
              return output.matches;
            } catch {
              const fallback = await fallbackExecutor.executeTool('search_symbols', input);
              return fallback.output.matches;
            }
          },
        })
      : fallbackExecutor;

    localExecutorCache = {
      repoId: index.repoId,
      indexedAt: index.indexedAt,
      budgetKey,
      workerBacked,
      executor,
    };
    return executor;
  }

  return create<WorkbenchState>()((set, get) => {
    function buildReplayExitPatch() {
      return get().mode === 'replay'
        ? {
            replayModeOpen: false,
            mode: 'ollama' as const,
            llmProvider: ollamaClient,
            budgetControls: createDefaultBudgetControls('ollama'),
          }
        : { replayModeOpen: false };
    }

    async function persistThread(thread: AgentThread): Promise<void> {
      try {
        await saveAgentThread(thread);
      } catch {
        // Non-fatal in private/restricted storage modes; keep UI state responsive.
      }
    }

    function ensureActiveThread(scopeOverride?: string | null): AgentThread | null {
      const state = get();
      if (!state.repoIndex) {
        return null;
      }
      if (state.activeThreadId) {
        const existing = state.threads.find((t) => t.id === state.activeThreadId);
        if (existing) {
          return existing;
        }
      }
      const now = Date.now();
      const scope = scopeOverride ?? state.scopePath ?? undefined;
      const newThread: AgentThread = {
        id: createId('thread'),
        repoId: state.repoIndex.repoId,
        title: 'New thread',
        createdAt: now,
        updatedAt: now,
        ...(scope ? { scopePath: scope } : {}),
        turns: [],
      };
      set((prev) => ({
        threads: [newThread, ...prev.threads],
        activeThreadId: newThread.id,
      }));
      return newThread;
    }

    async function appendImmediateAssistantError(
      threadId: string,
      message: string,
      scope?: string,
    ): Promise<void> {
      const errorTurn: AgentTurn = {
        id: createId('turn-asst'),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        ...(scope ? { scopePath: scope } : {}),
        traceSteps: [],
        error: message,
      };
      let updatedThread: AgentThread | undefined;
      set((prev) => ({
        threads: prev.threads.map((t) => {
          if (t.id !== threadId) {
            return t;
          }
          updatedThread = {
            ...t,
            updatedAt: Date.now(),
            turns: [...t.turns, errorTurn],
          };
          return updatedThread;
        }),
      }));
      if (updatedThread) {
        await persistThread(updatedThread);
      }
    }

    return {
      // Theme
      theme: initialTheme,
      setTheme(theme) {
        applyThemeToDom(theme);
        set({ theme });
      },
      toggleTheme() {
        const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark';
        applyThemeToDom(next);
        set({ theme: next });
      },

      // Runtime Mode & Ollama Diagnostics
      mode: 'ollama',
      selectedModel: null,
      diagnostics: createInitialDiagnostics(ollamaClient.baseUrl),
      isBenchmarking: false,
      llmProvider: ollamaClient,
      setMode(mode) {
        set({
          mode,
          replayModeOpen: mode === 'replay',
          llmProvider: mode === 'webllm' ? webllmClient : ollamaClient,
          budgetControls: createDefaultBudgetControls(mode),
        });
      },
      setSelectedModel(selectedModel) {
        set({ selectedModel });
      },
      async probeOllama() {
        const prevDiagnostics = get().diagnostics;
        set({
          diagnostics: {
            ...prevDiagnostics,
            status: 'checking',
          },
        });
        try {
          const diagnostics = await ollamaClient.probeConnection({
            includeModelDetails: true,
          });
          const currentSelected = get().selectedModel;
          const modelStillInstalled =
            currentSelected !== null &&
            diagnostics.models.some((model) => model.name === currentSelected);
          const nextSelectedModel = modelStillInstalled
            ? currentSelected
            : (diagnostics.models[0]?.name ?? null);

          set({
            diagnostics,
            selectedModel: nextSelectedModel,
          });
        } catch (err) {
          set({
            diagnostics: {
              ...prevDiagnostics,
              status: 'not_running',
              lastError: err instanceof Error ? err.message : String(err),
            },
          });
        }
      },
      async runOllamaBenchmark(modelName) {
        const model = modelName ?? get().selectedModel ?? get().diagnostics.models[0]?.name;
        if (!model) {
          return;
        }
        set({ isBenchmarking: true });
        try {
          const benchmark = await ollamaClient.runTokenBenchmark(model);
          set((prev) => ({
            diagnostics: {
              ...prev.diagnostics,
              benchmark,
            },
          }));
        } catch (err) {
          set((prev) => ({
            diagnostics: {
              ...prev.diagnostics,
              lastError: err instanceof Error ? err.message : String(err),
            },
          }));
        } finally {
          set({ isBenchmarking: false });
        }
      },

      // Mode B WebLLM State (US-3.05)
      webllmClient,
      webllmStatus: webllmClient.getStatus(),
      webllmLoadedModelId: webllmClient.getLoadedModelId(),
      webllmSelectedModelId: DEFAULT_WEBLLM_MODEL_ID,
      webllmOptedIn: false,
      webllmProgress: null,
      webllmError: null,
      webGpuSupport: null,
      isCheckingWebGpu: false,
      setWebllmSelectedModelId(modelId) {
        set({ webllmSelectedModelId: modelId });
      },
      setWebllmOptedIn(webllmOptedIn) {
        set({ webllmOptedIn });
      },
      async checkWebGpu() {
        set({ isCheckingWebGpu: true });
        try {
          const support = await checkWebGpuSupport();
          set({ webGpuSupport: support, isCheckingWebGpu: false });
        } catch (err) {
          set({
            webGpuSupport: {
              supported: false,
              reason: err instanceof Error ? err.message : String(err),
            },
            isCheckingWebGpu: false,
          });
        }
      },
      async loadWebLLMModel(modelId) {
        set({
          webllmStatus: 'loading',
          webllmSelectedModelId: modelId,
          webllmError: null,
          webllmProgress: {
            progress: 0,
            timeElapsed: 0,
            text: 'Initializing WebGPU runtime…',
          },
        });
        try {
          await webllmClient.loadModel(modelId, (report) => {
            set({ webllmProgress: report });
          });
          set({
            webllmStatus: webllmClient.getStatus(),
            webllmLoadedModelId: webllmClient.getLoadedModelId() ?? modelId,
            webllmProgress: null,
            webllmError: null,
          });
        } catch (err) {
          set({
            webllmStatus: 'error',
            webllmLoadedModelId: null,
            webllmProgress: null,
            webllmError: err instanceof Error ? err.message : 'Failed to load WebLLM model.',
          });
        }
      },
      async unloadWebLLMModel() {
        set({ webllmStatus: 'unloading' });
        try {
          await webllmClient.unload();
        } finally {
          set({
            webllmStatus: 'idle',
            webllmLoadedModelId: null,
            webllmProgress: null,
            webllmError: null,
          });
        }
      },

      // Dual-Model Routing (US-3.41) & Context Budgets (US-3.42)
      dualModelRouting: {
        enabled: false,
        plannerModel: 'qwen2.5-coder:3b',
        synthesizerModel: 'qwen2.5-coder:7b',
      },
      setDualModelRouting(partial) {
        set((prev) => ({
          dualModelRouting: {
            ...prev.dualModelRouting,
            ...partial,
          },
        }));
      },
      budgetControls: createDefaultBudgetControls('ollama'),
      lastTokenUsage: 0,
      updateBudgetControls(partial) {
        const state = get();
        set({
          budgetControls: clampBudgetControls(state.mode, {
            ...state.budgetControls,
            ...partial,
          }),
        });
      },
      resetBudgetControls() {
        set({
          budgetControls: createDefaultBudgetControls(get().mode),
        });
      },

      // Phase 3 Modals, Replay Mode & Snapshot Indexing
      settingsOpen: false,
      exportModalOpen: false,
      commandPaletteOpen: false,
      replayModeOpen: false,
      activeReplaySnapshot: MINI_API_REPLAY_SNAPSHOT,
      setSettingsOpen(settingsOpen) {
        set({ settingsOpen });
      },
      setExportModalOpen(exportModalOpen) {
        if (exportModalOpen && !get().repoIndex) {
          set({ exportModalOpen: false });
          return;
        }
        set({ exportModalOpen });
      },
      setCommandPaletteOpen(commandPaletteOpen) {
        set({ commandPaletteOpen });
      },
      setReplayModeOpen(replayModeOpen) {
        set({ replayModeOpen });
      },
      openReplayWithSnapshot(snapshot) {
        set({
          activeReplaySnapshot: snapshot,
          replayModeOpen: true,
          exportModalOpen: false,
        });
      },
      async indexSnapshotPayload(payload) {
        const snapshotRepoId = `snapshot:${payload.repoId}:${Date.now()}`;
        const result = await analysisClient.indexRepository({
          repoId: snapshotRepoId,
          name: payload.name,
          files: payload.files,
        });
        const fullMap = buildFileContentsMap(payload.files);
        const indexedContents: Record<string, string> = {};
        for (const filePath of Object.keys(result.index.files)) {
          if (fullMap[filePath] !== undefined) {
            indexedContents[filePath] = fullMap[filePath];
          }
        }
        return {
          index: result.index,
          fileContents: indexedContents,
        };
      },

      // Repository & Cache State
      repoIndex: null,
      fileContents: {},
      cachedRepos: [],
      activeDirectoryHandle: null,
      isIndexing: false,
      indexingProgress: null,
      indexingError: null,
      ingestionModalOpen: false,
      diagnosticsOpen: false,
      setIngestionModalOpen(ingestionModalOpen) {
        set({ ingestionModalOpen });
      },
      setDiagnosticsOpen(diagnosticsOpen) {
        set({ diagnosticsOpen });
      },

      async hydrateCachedRepos() {
        try {
          const cachedRepos = await listCachedRepos();
          set({ cachedRepos });
          const lastRepoId = readLastActiveRepoId();
          if (!get().repoIndex && !get().isIndexing && lastRepoId) {
            if (cachedRepos.some((repo) => repo.repoId === lastRepoId)) {
              await get().switchCachedRepo(lastRepoId);
            } else {
              writeLastActiveRepoId(null);
            }
          }
        } catch {
          set({ cachedRepos: [] });
        }
      },

      async indexPayload(payload) {
        activeIndexAbort?.abort();
        const controller = new AbortController();
        activeIndexAbort = controller;

        const currentIndex = get().repoIndex;
        const previousIndex =
          payload.isResync && currentIndex && currentIndex.repoId === payload.repo.repoId
            ? currentIndex
            : undefined;

        set({
          isIndexing: true,
          indexingError: null,
          indexingProgress: {
            stage: 'filtering',
            completed: 0,
            total: payload.files.length,
          },
        });

        try {
          const workerFilterOptions = pickWorkerFilterOptions(payload.filterOptions);
          const result = await analysisClient.indexRepository(
            {
              repoId: payload.repo.repoId,
              name: payload.repo.name,
              files: payload.files,
              ...(previousIndex ? { previousIndex } : {}),
              ...(workerFilterOptions ? { filterOptions: workerFilterOptions } : {}),
              signal: controller.signal,
            },
            (event) => {
              set({
                indexingProgress: {
                  stage: event.stage,
                  completed: event.completed,
                  total: event.total,
                  ...(event.currentFile ? { currentFile: event.currentFile } : {}),
                },
              });
            },
          );

          const fullMap = buildFileContentsMap(payload.files);
          const indexedFileContents: Record<string, string> = {};
          for (const filePath of Object.keys(result.index.files)) {
            if (fullMap[filePath] !== undefined) {
              indexedFileContents[filePath] = fullMap[filePath];
            }
          }

          await saveRepoCache({
            index: result.index,
            fileContents: indexedFileContents,
          });

          const [cachedRepos, loadedThreads, loadedRuleConfig, loadedTriageEntries] =
            await Promise.all([
              listCachedRepos().catch(() => get().cachedRepos),
              listRepoThreads(result.index.repoId).catch(() => []),
              loadAuditRuleConfig(result.index.repoId).catch(() => undefined),
              loadRepoTriageEntries(result.index.repoId).catch(() => []),
            ]);

          const effectiveRuleConfig = loadedRuleConfig ?? createDefaultAuditRuleConfig();
          const baseFindings = loadedRuleConfig
            ? runDeterministicPreScan(result.index, indexedFileContents, effectiveRuleConfig)
            : result.index.preScanFindings;
          const triagedFindings = applyTriageToFindings(
            baseFindings,
            result.index,
            loadedTriageEntries,
          );
          const hydratedIndex: RepoIndex = {
            ...result.index,
            preScanFindings: triagedFindings,
          };

          workerIndexedRepoId = hydratedIndex.repoId;
          localExecutorCache = null;
          if (payload.filterOptions) {
            savedRepoFilterOptions.set(
              hydratedIndex.repoId,
              stripGitignoreFromFilterOptions(payload.filterOptions),
            );
          }

          const isSameRepo = currentIndex?.repoId === hydratedIndex.repoId;
          if (!isSameRepo) {
            activeTriageAbort?.abort();
          }

          const prevSelected = get().selectedFilePath;
          const nextSelected =
            prevSelected && isSameRepo && hydratedIndex.files[prevSelected]
              ? prevSelected
              : pickDefaultFile(hydratedIndex);

          writeLastActiveRepoId(hydratedIndex.repoId);

          set({
            ...buildReplayExitPatch(),
            exportModalOpen: false,
            repoIndex: hydratedIndex,
            fileContents: indexedFileContents,
            cachedRepos,
            ...(payload.directoryHandle
              ? { activeDirectoryHandle: payload.directoryHandle }
              : payload.isResync
                ? {}
                : { activeDirectoryHandle: null }),
            threads: loadedThreads,
            activeThreadId: loadedThreads[0]?.id ?? null,
            auditRuleConfig: effectiveRuleConfig,
            localTriageEntries: loadedTriageEntries,
            auditTriageMetadata: {},
            isAuditTriageRunning: false,
            auditTriageProgress: null,
            auditTriageSummary: null,
            auditTriageError: null,
            diagramFocusPath: isSameRepo ? get().diagramFocusPath : null,
            diagramFocusHops: isSameRepo ? get().diagramFocusHops : 2,
            diagramPreferredKind: isSameRepo ? get().diagramPreferredKind : 'system_architecture',
            diagramSequenceEntryPath: isSameRepo ? get().diagramSequenceEntryPath : null,
            onboardingStepIndex: isSameRepo ? get().onboardingStepIndex : 0,
            onboardingCompletedPaths: isSameRepo ? get().onboardingCompletedPaths : [],
            onboardingBannerActive: isSameRepo ? get().onboardingBannerActive : false,
            selectedFilePath: nextSelected,
            highlightedRange: null,
            scrollToLine: null,
            blastRadiusResult: null,
            blastTargetPath: null,
            highlightedTreePaths: new Set<string>(),
            callerResults: {},
            loadingCallersFor: null,
            callerErrors: {},
            citationHistory: [],
            citationHistoryIndex: -1,
            scopePath: null,
            isIndexing: false,
            indexingProgress: null,
            indexingError: null,
            ingestionModalOpen: false,
            leftTab: 'tree',
            centerTab: 'code',
          });

          if (payload.isResync && previousIndex) {
            let removedCount = 0;
            for (const prevPath of Object.keys(previousIndex.files)) {
              if (!hydratedIndex.files[prevPath]) {
                removedCount += 1;
              }
            }
            pushToast({
              title: 'Folder re-synced',
              description: `${result.reparsedFiles} updated · ${removedCount} removed · ${Math.round(result.durationMs)} ms`,
              tone: 'success',
            });
          } else {
            pushToast({
              title: `Indexed ${hydratedIndex.totalFiles} ${hydratedIndex.totalFiles === 1 ? 'file' : 'files'} in ${Math.round(result.durationMs)} ms`,
              tone: 'success',
            });
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            set({ isIndexing: false, indexingProgress: null });
            return;
          }
          set({
            isIndexing: false,
            indexingProgress: null,
            indexingError: err instanceof Error ? err.message : 'Failed to index repository.',
          });
        } finally {
          if (activeIndexAbort === controller) {
            activeIndexAbort = null;
          }
        }
      },

      async loadSampleRepoById(sampleId) {
        set({ isIndexing: true, indexingError: null });
        try {
          const repo = await ingestSampleRepo(sampleId);
          await get().indexPayload({
            repo,
            files: repo.files,
            budget: repo.budget,
            filterOptions: { skipTests: false, skipGenerated: false },
            isResync: false,
          });
        } catch (err) {
          set({
            isIndexing: false,
            indexingError: err instanceof Error ? err.message : 'Failed to load sample repository.',
          });
        }
      },

      async switchCachedRepo(repoId) {
        const record = await loadRepoCache(repoId);
        if (!record) {
          return;
        }
        get().stopAgentGeneration();
        get().stopAuditTriage();
        const [loadedThreads, loadedRuleConfig, loadedTriageEntries] = await Promise.all([
          listRepoThreads(repoId).catch(() => []),
          loadAuditRuleConfig(repoId).catch(() => undefined),
          loadRepoTriageEntries(repoId).catch(() => []),
        ]);
        const effectiveRuleConfig = loadedRuleConfig ?? createDefaultAuditRuleConfig();
        const baseFindings = loadedRuleConfig
          ? runDeterministicPreScan(record.index, record.fileContents, effectiveRuleConfig)
          : record.index.preScanFindings;
        const triagedFindings = applyTriageToFindings(
          baseFindings,
          record.index,
          loadedTriageEntries,
        );
        const hydratedIndex: RepoIndex = {
          ...record.index,
          preScanFindings: triagedFindings,
        };
        localExecutorCache = null;
        writeLastActiveRepoId(hydratedIndex.repoId);

        set({
          ...buildReplayExitPatch(),
          exportModalOpen: false,
          repoIndex: hydratedIndex,
          fileContents: record.fileContents,
          activeDirectoryHandle: null,
          threads: loadedThreads,
          activeThreadId: loadedThreads[0]?.id ?? null,
          auditRuleConfig: effectiveRuleConfig,
          localTriageEntries: loadedTriageEntries,
          auditTriageMetadata: {},
          isAuditTriageRunning: false,
          auditTriageProgress: null,
          auditTriageSummary: null,
          auditTriageError: null,
          diagramFocusPath: null,
          diagramFocusHops: 2,
          diagramPreferredKind: 'system_architecture',
          diagramSequenceEntryPath: null,
          onboardingStepIndex: 0,
          onboardingCompletedPaths: [],
          onboardingBannerActive: false,
          selectedFilePath: pickDefaultFile(hydratedIndex),
          highlightedRange: null,
          scrollToLine: null,
          blastRadiusResult: null,
          blastTargetPath: null,
          highlightedTreePaths: new Set<string>(),
          callerResults: {},
          loadingCallersFor: null,
          callerErrors: {},
          citationHistory: [],
          citationHistoryIndex: -1,
          scopePath: null,
          leftTab: 'tree',
          centerTab: 'code',
          indexingError: null,
        });
      },

      async resyncActiveFolder() {
        const handle = get().activeDirectoryHandle;
        if (!handle) {
          set({ ingestionModalOpen: true });
          return;
        }
        set({ isIndexing: true, indexingError: null });
        try {
          const currentId = get().repoIndex?.repoId;
          const savedFilterOptions = currentId ? savedRepoFilterOptions.get(currentId) : undefined;
          const resyncFilterOptions: IngestionFilterOptions = savedFilterOptions
            ? { ...savedFilterOptions }
            : { skipTests: false, skipGenerated: false };
          const repo = await ingestDirectoryHandle(handle, resyncFilterOptions);
          const syncedRepo = currentId ? { ...repo, repoId: currentId } : repo;
          await get().indexPayload({
            repo: syncedRepo,
            files: syncedRepo.files,
            budget: syncedRepo.budget,
            filterOptions: {
              ...resyncFilterOptions,
              gitignoreContents: syncedRepo.gitignoreContents,
            },
            isResync: true,
            directoryHandle: handle,
          });
        } catch (err) {
          set({
            isIndexing: false,
            indexingError: err instanceof Error ? err.message : 'Failed to re-sync folder.',
          });
        }
      },

      async purgeAllCaches() {
        get().stopAgentGeneration();
        get().stopAuditTriage();
        activeIndexAbort?.abort();
        activeIndexAbort = null;

        await Promise.all([
          purgeAllRepoCaches(),
          purgeAllAgentThreads(),
          purgeAllAuditRuleConfigs(),
          purgeAllTriageEntries(),
        ]);

        if (webllmClient.getLoadedModelId() || get().webllmLoadedModelId) {
          await get().unloadWebLLMModel();
        }

        if (ownsAnalysisClient) {
          analysisClient.dispose();
          analysisClient = createAnalysisClient();
        }
        workerIndexedRepoId = null;
        localExecutorCache = null;
        savedRepoFilterOptions.clear();
        writeLastActiveRepoId(null);

        set({
          ...buildReplayExitPatch(),
          exportModalOpen: false,
          repoIndex: null,
          fileContents: {},
          cachedRepos: [],
          activeDirectoryHandle: null,
          isIndexing: false,
          indexingProgress: null,
          indexingError: null,
          selectedFilePath: null,
          highlightedRange: null,
          scrollToLine: null,
          citationHistory: [],
          citationHistoryIndex: -1,
          blastRadiusResult: null,
          blastTargetPath: null,
          highlightedTreePaths: new Set<string>(),
          callerResults: {},
          loadingCallersFor: null,
          callerErrors: {},
          onboardingStepIndex: 0,
          onboardingCompletedPaths: [],
          onboardingBannerActive: false,
          diagramFocusPath: null,
          diagramFocusHops: 2,
          diagramPreferredKind: 'system_architecture',
          diagramSequenceEntryPath: null,
          diagramFocusSyncKey: 0,
          auditRuleConfig: createDefaultAuditRuleConfig(),
          localTriageEntries: [],
          auditTriageMetadata: {},
          isAuditTriageRunning: false,
          auditTriageProgress: null,
          auditTriageSummary: null,
          auditTriageError: null,
          threads: [],
          activeThreadId: null,
          scopePath: null,
          isAgentRunning: false,
          liveChecklist: [],
          liveTraceSteps: [],
          liveStreamingContent: '',
          liveCitationHealth: null,
          liveStreamingTurnId: null,
          lastTokenUsage: 0,
          leftTab: 'tree',
          centerTab: 'code',
        });

        pushToast({
          title: 'Local repository cache purged',
          tone: 'info',
        });
      },

      // Navigation & Editor State
      selectedFilePath: null,
      highlightedRange: null,
      scrollToLine: null,
      citationHistory: [],
      citationHistoryIndex: -1,
      blastRadiusResult: null,
      blastTargetPath: null,
      highlightedTreePaths: new Set<string>(),
      callerResults: {},
      loadingCallersFor: null,
      callerErrors: {},
      leftTab: 'tree',
      centerTab: 'code',
      setLeftTab(leftTab) {
        set({ leftTab });
      },
      setCenterTab(centerTab) {
        set({ centerTab });
      },
      selectFile(path) {
        set({
          selectedFilePath: path,
          centerTab: 'code',
          scrollToLine: null,
          highlightedRange: null,
        });
      },
      jumpToCitation(citation) {
        const prev = get();
        const truncated = prev.citationHistory.slice(0, prev.citationHistoryIndex + 1);
        const nextHistory = [...truncated, citation].slice(-MAX_CITATION_HISTORY);
        set({
          selectedFilePath: citation.filePath,
          highlightedRange: {
            filePath: citation.filePath,
            startLine: citation.startLine,
            endLine: citation.endLine,
            status: citation.status,
          },
          scrollToLine: citation.startLine,
          centerTab: 'code',
          citationHistory: nextHistory,
          citationHistoryIndex: nextHistory.length - 1,
        });
      },
      jumpToLocation(filePath, startLine, endLine) {
        set({
          selectedFilePath: filePath,
          highlightedRange: {
            filePath,
            startLine,
            endLine: endLine ?? startLine,
          },
          scrollToLine: startLine,
          centerTab: 'code',
        });
      },
      navigateCitationBack() {
        const { citationHistory, citationHistoryIndex } = get();
        if (citationHistoryIndex <= 0) {
          return;
        }
        const nextIndex = citationHistoryIndex - 1;
        const citation = citationHistory[nextIndex];
        if (!citation) {
          return;
        }
        set({
          citationHistoryIndex: nextIndex,
          selectedFilePath: citation.filePath,
          highlightedRange: {
            filePath: citation.filePath,
            startLine: citation.startLine,
            endLine: citation.endLine,
            status: citation.status,
          },
          scrollToLine: citation.startLine,
          centerTab: 'code',
        });
      },
      navigateCitationForward() {
        const { citationHistory, citationHistoryIndex } = get();
        if (citationHistoryIndex < 0 || citationHistoryIndex >= citationHistory.length - 1) {
          return;
        }
        const nextIndex = citationHistoryIndex + 1;
        const citation = citationHistory[nextIndex];
        if (!citation) {
          return;
        }
        set({
          citationHistoryIndex: nextIndex,
          selectedFilePath: citation.filePath,
          highlightedRange: {
            filePath: citation.filePath,
            startLine: citation.startLine,
            endLine: citation.endLine,
            status: citation.status,
          },
          scrollToLine: citation.startLine,
          centerTab: 'code',
        });
      },
      navigateCitationHistory(direction) {
        if (direction === 'back') {
          get().navigateCitationBack();
        } else {
          get().navigateCitationForward();
        }
      },
      async runBlastRadius(filePath) {
        const { repoIndex } = get();
        if (!repoIndex) {
          return;
        }

        let result: GetDependentsOutput;
        if (workerIndexedRepoId === repoIndex.repoId) {
          try {
            result = await analysisClient.runTool(repoIndex.repoId, 'get_dependents', {
              filePath,
              depth: 5,
            });
          } catch {
            result = computeReverseBlastRadius(filePath, repoIndex.edges, 5);
          }
        } else {
          result = computeReverseBlastRadius(filePath, repoIndex.edges, 5);
        }

        const highlighted = new Set<string>([
          filePath,
          ...result.direct,
          ...result.transitive.map((entry) => entry.path),
        ]);

        set({
          blastRadiusResult: result,
          blastTargetPath: filePath,
          highlightedTreePaths: highlighted,
          leftTab: 'blast',
        });
      },
      setBlastRadiusResult(targetPath, result) {
        const prev = get();
        if (
          prev.blastTargetPath === targetPath &&
          prev.blastRadiusResult &&
          prev.blastRadiusResult.totalImpacted === result.totalImpacted &&
          prev.blastRadiusResult.direct.length === result.direct.length &&
          prev.blastRadiusResult.transitive.length === result.transitive.length &&
          prev.blastRadiusResult.direct.every((p, i) => p === result.direct[i]) &&
          prev.blastRadiusResult.transitive.every(
            (e, i) =>
              e.path === result.transitive[i]?.path && e.hop === result.transitive[i]?.hop,
          )
        ) {
          return;
        }
        set({
          blastTargetPath: targetPath,
          blastRadiusResult: result,
        });
      },
      clearBlastRadius() {
        set({
          blastRadiusResult: null,
          blastTargetPath: null,
          highlightedTreePaths: new Set<string>(),
        });
      },
      setHighlightedTreePaths(paths) {
        set({ highlightedTreePaths: new Set<string>(paths) });
      },

      // Onboarding Tour State
      onboardingStepIndex: 0,
      onboardingCompletedPaths: [],
      onboardingBannerActive: false,
      setOnboardingStepIndex(index) {
        set({ onboardingStepIndex: Math.max(0, Math.floor(index)) });
      },
      toggleOnboardingStepCompleted(filePath) {
        set((prev) => {
          const exists = prev.onboardingCompletedPaths.includes(filePath);
          return {
            onboardingCompletedPaths: exists
              ? prev.onboardingCompletedPaths.filter((p) => p !== filePath)
              : [...prev.onboardingCompletedPaths, filePath],
          };
        });
      },
      setOnboardingBannerActive(active) {
        set({ onboardingBannerActive: active });
      },
      dismissOnboardingBanner() {
        set({ onboardingBannerActive: false });
      },

      // Diagram Focus Sync State
      diagramFocusPath: null,
      diagramFocusHops: 2,
      diagramPreferredKind: 'system_architecture',
      diagramSequenceEntryPath: null,
      diagramFocusSyncKey: 0,
      openDiagramWithFocus(filePath, hops = 2) {
        const { repoIndex, diagramFocusSyncKey } = get();
        if (!repoIndex) {
          set({
            diagramFocusPath: filePath,
            diagramFocusHops: hops,
            diagramPreferredKind: 'dependency_graph',
            diagramFocusSyncKey: diagramFocusSyncKey + 1,
            centerTab: 'diagram',
          });
          return;
        }
        const result = computeReverseBlastRadius(filePath, repoIndex.edges, hops);
        const highlighted = new Set<string>([
          filePath,
          ...result.direct,
          ...result.transitive.map((entry) => entry.path),
        ]);
        set({
          selectedFilePath: filePath,
          blastRadiusResult: result,
          blastTargetPath: filePath,
          highlightedTreePaths: highlighted,
          diagramFocusPath: filePath,
          diagramFocusHops: hops,
          diagramPreferredKind: 'dependency_graph',
          diagramFocusSyncKey: diagramFocusSyncKey + 1,
          centerTab: 'diagram',
        });
      },
      openSequenceDiagramForFile(filePath) {
        set((prev) => ({
          selectedFilePath: filePath,
          diagramSequenceEntryPath: filePath,
          diagramPreferredKind: 'sequence',
          diagramFocusSyncKey: prev.diagramFocusSyncKey + 1,
          centerTab: 'diagram',
        }));
      },

      // Audit Rules & Multi-Stage Triage State
      auditRuleConfig: createDefaultAuditRuleConfig(),
      localTriageEntries: [],
      auditTriageMetadata: {},
      isAuditTriageRunning: false,
      auditTriageProgress: null,
      auditTriageSummary: null,
      auditTriageError: null,
      async updateAuditRuleConfig(nextConfig) {
        const normalized = mergeAuditRuleConfig(nextConfig);
        const { repoIndex, fileContents, localTriageEntries } = get();

        if (!repoIndex) {
          set({ auditRuleConfig: normalized });
          return;
        }

        const freshFindings = runDeterministicPreScan(repoIndex, fileContents, normalized);
        const triagedFindings = applyTriageToFindings(
          freshFindings,
          repoIndex,
          localTriageEntries,
        );
        const updatedIndex: RepoIndex = {
          ...repoIndex,
          preScanFindings: triagedFindings,
        };
        localExecutorCache = null;

        set({
          auditRuleConfig: normalized,
          repoIndex: updatedIndex,
          auditTriageMetadata: {},
          auditTriageSummary: null,
        });

        await saveAuditRuleConfig(repoIndex.repoId, normalized).catch(() => {
          // Keep in-memory state responsive when storage is unavailable.
        });
      },
      async resetAuditRuleConfig() {
        await get().updateAuditRuleConfig(createDefaultAuditRuleConfig());
      },
      async saveLocalTriage(finding, decision, note) {
        const { repoIndex, localTriageEntries } = get();
        if (!repoIndex) {
          return;
        }
        const key = buildFindingTriageKey(finding, repoIndex);
        const saved = await saveFindingTriage({
          key,
          repoId: repoIndex.repoId,
          ruleId: finding.ruleId,
          filePath: finding.filePath,
          decision,
          ...(note !== undefined ? { note } : {}),
        });

        const nextEntries = [
          saved,
          ...localTriageEntries.filter((entry) => entry.key !== saved.key),
        ].sort((a, b) => b.updatedAt - a.updatedAt);

        const nextFindings = applyTriageToFindings(
          repoIndex.preScanFindings,
          repoIndex,
          nextEntries,
        );
        localExecutorCache = null;

        set({
          localTriageEntries: nextEntries,
          repoIndex: {
            ...repoIndex,
            preScanFindings: nextFindings,
          },
        });
      },
      stopAuditTriage() {
        if (activeTriageAbort) {
          activeTriageAbort.abort();
        }
      },
      async runAuditTriage() {
        const state = get();
        if (!state.repoIndex || state.isAuditTriageRunning) {
          return;
        }
        if (state.repoIndex.preScanFindings.length === 0) {
          set({ auditTriageError: 'No Stage 1 pre-scan findings are available to triage.' });
          return;
        }
        let triageProvider: LlmChatProvider;
        let triageModel: string;

        if (state.mode === 'replay') {
          set({
            auditTriageError:
              'Static Replay Mode is read-only. Switch to Localhost Ollama or Browser WebLLM to run live triage.',
          });
          return;
        } else if (state.mode === 'webllm') {
          const loadedModel = state.webllmLoadedModelId ?? webllmClient.getLoadedModelId();
          if (!loadedModel) {
            set({
              auditTriageError:
                'No Mode B WebLLM model is loaded yet. Open Settings → Mode B (Browser WebLLM) to opt in and load a WebGPU model.',
            });
            return;
          }
          triageProvider = webllmClient;
          triageModel = loadedModel;
        } else {
          if (state.diagnostics.status !== 'connected') {
            set({
              auditTriageError:
                'Ollama is not connected. Open Ollama Diagnostics to check server status, CORS settings, and installed models.',
            });
            return;
          }
          const baseModel = state.selectedModel ?? state.diagnostics.models[0]?.name;
          if (!baseModel) {
            set({
              auditTriageError:
                'No local Ollama model is installed or selected. Open Ollama Diagnostics to pull or select a model.',
            });
            return;
          }
          if (state.dualModelRouting.enabled) {
            const routed = createRoleAwareProvider(ollamaClient, baseModel, state.dualModelRouting);
            triageProvider = routed.forRole('triage');
            triageModel = routed.resolveModel('triage');
          } else {
            triageProvider = ollamaClient;
            triageModel = baseModel;
          }
        }

        activeTriageAbort?.abort();
        const controller = new AbortController();
        activeTriageAbort = controller;

        set({
          isAuditTriageRunning: true,
          auditTriageError: null,
          auditTriageProgress: {
            stage: 'rank',
            completed: 0,
            total: state.repoIndex.preScanFindings.length,
            message: 'Ranking Stage 1 audit candidates…',
          },
        });

        try {
          const budgetOverrides = toContextBudgetProfile(state.mode, state.budgetControls);
          const toolExecutor = getOrCreateLocalExecutor(
            state.repoIndex,
            state.fileContents,
            budgetOverrides,
          );
          const result = await runMultiStageAuditTriage({
            findings: state.repoIndex.preScanFindings,
            index: state.repoIndex,
            fileContents: state.fileContents,
            toolExecutor,
            llmProvider: triageProvider,
            model: triageModel,
            mode: state.mode,
            budgetOverrides,
            signal: controller.signal,
            onProgress(progress) {
              set({ auditTriageProgress: progress });
            },
          });

          const latest = get();
          if (latest.repoIndex?.repoId === state.repoIndex.repoId) {
            const mergedFindings = applyTriageToFindings(
              result.findings,
              latest.repoIndex,
              latest.localTriageEntries,
            );
            localExecutorCache = null;
            set({
              repoIndex: {
                ...latest.repoIndex,
                preScanFindings: mergedFindings,
              },
              auditTriageMetadata: result.metadataByFindingId,
              auditTriageSummary: result.summary,
              isAuditTriageRunning: false,
              auditTriageProgress: null,
            });
          } else {
            set({
              isAuditTriageRunning: false,
              auditTriageProgress: null,
            });
          }
        } catch (err) {
          set({
            isAuditTriageRunning: false,
            auditTriageProgress: null,
            auditTriageError:
              err instanceof Error ? err.message : 'Multi-stage LLM audit triage failed.',
          });
        } finally {
          if (activeTriageAbort === controller) {
            activeTriageAbort = null;
          }
        }
      },
      async findCallersForSymbol(symbol) {
        const { repoIndex, fileContents } = get();
        if (!repoIndex) {
          return;
        }

        set((prev) => ({
          loadingCallersFor: symbol.id,
          callerErrors: {
            ...prev.callerErrors,
            [symbol.id]: undefined,
          },
        }));

        try {
          let output: FindReferencesOutput;
          if (workerIndexedRepoId === repoIndex.repoId) {
            output = await analysisClient.runTool(repoIndex.repoId, 'find_references', {
              symbolName: symbol.name,
              limit: 50,
            });
          } else {
            const executor = getOrCreateLocalExecutor(repoIndex, fileContents);
            const execResult = await executor.executeTool('find_references', {
              symbolName: symbol.name,
              limit: 50,
            });
            output = execResult.output;
          }

          set((prev) => ({
            loadingCallersFor: prev.loadingCallersFor === symbol.id ? null : prev.loadingCallersFor,
            callerResults: {
              ...prev.callerResults,
              [symbol.id]: output,
            },
          }));
        } catch (err) {
          set((prev) => ({
            loadingCallersFor: prev.loadingCallersFor === symbol.id ? null : prev.loadingCallersFor,
            callerErrors: {
              ...prev.callerErrors,
              [symbol.id]: err instanceof Error ? err.message : 'Failed to find callers.',
            },
          }));
        }
      },

      // Agent Workbench State
      threads: [],
      activeThreadId: null,
      scopePath: null,
      isAgentRunning: false,
      liveChecklist: [],
      liveTraceSteps: [],
      liveStreamingContent: '',
      liveCitationHealth: null,
      liveStreamingTurnId: null,

      createThread() {
        const { repoIndex, scopePath } = get();
        if (!repoIndex) {
          return null;
        }
        const now = Date.now();
        const thread: AgentThread = {
          id: createId('thread'),
          repoId: repoIndex.repoId,
          title: 'New thread',
          createdAt: now,
          updatedAt: now,
          ...(scopePath ? { scopePath } : {}),
          turns: [],
        };
        set((prev) => ({
          threads: [thread, ...prev.threads],
          activeThreadId: thread.id,
        }));
        return thread;
      },

      selectThread(threadId) {
        set({ activeThreadId: threadId });
      },

      async deleteThread(threadId) {
        await deleteAgentThread(threadId).catch(() => {});
        set((prev) => {
          const remaining = prev.threads.filter((t) => t.id !== threadId);
          return {
            threads: remaining,
            activeThreadId:
              prev.activeThreadId === threadId ? (remaining[0]?.id ?? null) : prev.activeThreadId,
          };
        });
      },

      setScopePath(scopePath) {
        set({ scopePath });
      },

      stopAgentGeneration() {
        if (activeAgentAbort) {
          activeAgentAbort.abort();
        }
      },

      async sendQuestion(question, presetId) {
        const trimmed = question.trim();
        if (!trimmed) {
          return;
        }
        const state = get();
        if (!state.repoIndex || state.isAgentRunning) {
          return;
        }

        const thread = ensureActiveThread();
        if (!thread) {
          return;
        }

        const scope = state.scopePath ?? undefined;
        const userTurn: AgentTurn = {
          id: createId('turn-user'),
          role: 'user',
          content: trimmed,
          createdAt: Date.now(),
          ...(scope ? { scopePath: scope } : {}),
          ...(presetId ? { presetId } : {}),
          traceSteps: [],
        };

        const priorTurns = thread.turns;
        const updatedTitle =
          thread.turns.length === 0 ? truncateTitle(trimmed) : thread.title;

        set((prev) => ({
          threads: prev.threads.map((t) =>
            t.id === thread.id
              ? {
                  ...t,
                  title: updatedTitle,
                  updatedAt: Date.now(),
                  ...(scope ? { scopePath: scope } : {}),
                  turns: [...t.turns, userTurn],
                }
              : t,
          ),
        }));

        let activeProvider: LlmChatProvider;
        let primaryModel: string;
        let plannerModel: string | undefined;
        let synthesizerModel: string | undefined;

        if (state.mode === 'replay') {
          await appendImmediateAssistantError(
            thread.id,
            'Static Replay Mode is read-only playback. Switch to Localhost Ollama or Browser WebLLM to run live grounded Q&A.',
            scope,
          );
          return;
        } else if (state.mode === 'webllm') {
          const loadedModel = state.webllmLoadedModelId ?? webllmClient.getLoadedModelId();
          if (!loadedModel) {
            await appendImmediateAssistantError(
              thread.id,
              'No Mode B WebLLM model is loaded yet. Open Settings → Mode B (Browser WebLLM) to opt in and load a WebGPU model.',
              scope,
            );
            return;
          }
          activeProvider = webllmClient;
          primaryModel = loadedModel;
        } else {
          if (state.diagnostics.status !== 'connected') {
            await appendImmediateAssistantError(
              thread.id,
              'Ollama is not connected. Open the Ollama Diagnostics drawer to check server status, CORS settings, and installed models.',
              scope,
            );
            return;
          }

          const baseModel = state.selectedModel ?? state.diagnostics.models[0]?.name;
          if (!baseModel) {
            await appendImmediateAssistantError(
              thread.id,
              'No local Ollama model is installed or selected. Open Ollama Diagnostics to pull or select a model.',
              scope,
            );
            return;
          }

          primaryModel = baseModel;
          if (state.dualModelRouting.enabled) {
            const routed = createRoleAwareProvider(ollamaClient, baseModel, state.dualModelRouting);
            activeProvider = routed;
            plannerModel = routed.resolveModel('planner');
            synthesizerModel = routed.resolveModel('synthesis');
          } else {
            activeProvider = ollamaClient;
          }
        }

        const controller = new AbortController();
        activeAgentAbort = controller;
        const turnId = createId('turn-asst');

        set({
          isAgentRunning: true,
          liveChecklist: [],
          liveTraceSteps: [],
          liveStreamingContent: '',
          liveCitationHealth: null,
          liveStreamingTurnId: turnId,
          lastTokenUsage: 0,
        });

        try {
          const budgetOverrides = toContextBudgetProfile(state.mode, state.budgetControls);
          const toolExecutor = getOrCreateLocalExecutor(
            state.repoIndex,
            state.fileContents,
            budgetOverrides,
          );
          const finalTurn = await runVerifyAndExplainAgent({
            question: trimmed,
            index: state.repoIndex,
            toolExecutor,
            llmProvider: activeProvider,
            model: primaryModel,
            ...(plannerModel ? { plannerModel } : {}),
            ...(synthesizerModel ? { synthesizerModel } : {}),
            mode: state.mode,
            budgetOverrides,
            skeletonFirst: state.budgetControls.skeletonFirst,
            strictVerification: state.budgetControls.strictVerification,
            ...(scope ? { scopePath: scope } : {}),
            ...(presetId ? { presetId } : {}),
            history: priorTurns,
            signal: controller.signal,
            turnId,
            onEvent(event) {
              if (event.type === 'checklist') {
                set({ liveChecklist: event.checklist });
              } else if (event.type === 'step_complete') {
                set((prev) => ({
                  liveTraceSteps: [...prev.liveTraceSteps, event.traceStep],
                  lastTokenUsage: prev.lastTokenUsage + event.traceStep.tokensUsed,
                }));
              } else if (event.type === 'token') {
                set((prev) => ({
                  liveStreamingContent: prev.liveStreamingContent + event.delta,
                }));
              } else if (event.type === 'repair_start' && event.reason === 'citation_verification') {
                set({ liveStreamingContent: '' });
              } else if (event.type === 'citation_health') {
                set({ liveCitationHealth: event.citationHealth });
              }
            },
          });

          let savedThread: AgentThread | undefined;
          set((prev) => ({
            threads: prev.threads.map((t) => {
              if (t.id !== thread.id) {
                return t;
              }
              savedThread = {
                ...t,
                updatedAt: Date.now(),
                turns: [...t.turns, finalTurn],
              };
              return savedThread;
            }),
            isAgentRunning: false,
            liveChecklist: [],
            liveTraceSteps: [],
            liveStreamingContent: '',
            liveCitationHealth: null,
            liveStreamingTurnId: null,
            ...(finalTurn.totalTokens !== undefined ? { lastTokenUsage: finalTurn.totalTokens } : {}),
          }));
          if (savedThread) {
            await persistThread(savedThread);
          }
        } catch (err) {
          await appendImmediateAssistantError(
            thread.id,
            err instanceof Error ? err.message : 'Agent investigation failed.',
            scope,
          );
        } finally {
          if (activeAgentAbort === controller) {
            activeAgentAbort = null;
          }
          set({
            isAgentRunning: false,
            liveChecklist: [],
            liveTraceSteps: [],
            liveStreamingContent: '',
            liveCitationHealth: null,
            liveStreamingTurnId: null,
          });
        }
      },

      async runPreset(preset) {
        await get().sendQuestion(preset.prompt, preset.id);
      },

      async runSelectionAction(req) {
        if (req.action === 'find_callers' && req.enclosingSymbol) {
          await get().findCallersForSymbol(req.enclosingSymbol);
        }
        // Keep repo-wide scope unpinned for cross-file actions (find_callers and check_security,
        // which verifies caller sanitization across modules) so find_references and grep_code
        // are not blinded to callers outside req.filePath.
        const needsCrossFileScope =
          req.action === 'find_callers' || req.action === 'check_security';
        set({ scopePath: needsCrossFileScope ? null : req.filePath });
        const prompt = buildSelectionPrompt({
          action: req.action,
          filePath: req.filePath,
          startLine: req.startLine,
          endLine: req.endLine,
          selectedText: req.selectedText,
          ...(req.enclosingSymbol ? { enclosingSymbol: req.enclosingSymbol } : {}),
        });
        await get().sendQuestion(prompt);
      },

      dispose() {
        activeAgentAbort?.abort();
        activeTriageAbort?.abort();
        activeIndexAbort?.abort();
        activeAgentAbort = null;
        activeTriageAbort = null;
        activeIndexAbort = null;
        if (ownsAnalysisClient) {
          analysisClient.dispose();
        }
        if (webllmClient.getLoadedModelId()) {
          void webllmClient.unload().catch(() => {});
        }
      },
    };
  });
}

export const useWorkbenchStore = createWorkbenchStore();
