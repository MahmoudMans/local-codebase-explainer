import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Radar,
  Sparkles,
} from 'lucide-react';
import { AgentWorkbench } from '@/components/agent';
import { FindingsBoard, RefactoringAdvisorPanel } from '@/components/audit/board';
import { AuditRuleManager, DeadCodeExplorer } from '@/components/audit/rules';
import { BlastRadiusPanel } from '@/components/blast';
import { OllamaDiagnosticsDrawer } from '@/components/diagnostics';
import { ManualDiffExplorer } from '@/components/diff';
import type { CodeWorkspaceProps } from '@/components/editor';
import { ExportCenterModal } from '@/components/export';
import { HotspotMatrix } from '@/components/hotspots';
import { IngestionModal, type IngestionSourceTab } from '@/components/ingestion';
import { TopBar, WorkbenchShell } from '@/components/layout';
import { DataFlowTracerPanel, OnboardingDock, OnboardingTourPanel } from '@/components/onboarding';
import { CommandPalette, type CommandPaletteActionId } from '@/components/palette';
import { SettingsDrawer } from '@/components/settings';
import { ToastViewport } from '@/components/toast';
import { AnnotatedFileTree } from '@/components/tree';
import { WelcomeCanvas } from '@/components/welcome';
import { AGENT_PRESETS, type AgentThread, type AgentTurn } from '@/engine/agent';
import { findDeadCodeCandidates } from '@/engine/audit/prescan';
import type { AuditReportFilters } from '@/engine/export';
import { RAM_TIER_RECOMMENDATIONS } from '@/engine/llm';
import { createRoleAwareProvider } from '@/engine/llm/webllm';
import { buildOnboardingTour } from '@/engine/onboarding';
import { useKeyboardShortcuts } from '@/hooks';
import { applyThemeClass, useWorkbenchStore, type WorkbenchStore } from '@/store';
import type { CodeSymbol, PreScanFinding } from '@/types';

let resolvedCodeWorkspace: ComponentType<CodeWorkspaceProps> | null = null;

const loadCodeWorkspaceModule = () =>
  import('@/components/editor').then((mod) => {
    resolvedCodeWorkspace = mod.CodeWorkspace;
    return { default: mod.CodeWorkspace };
  });

const LazyCodeWorkspace = lazy(loadCodeWorkspaceModule);

const LazyDiagramCanvas = lazy(() =>
  import('@/components/diagrams').then((mod) => ({ default: mod.DiagramCanvas })),
);

const LazyReplayShowcaseViewer = lazy(() =>
  import('@/components/replay').then((mod) => ({ default: mod.ReplayShowcaseViewer })),
);

type AuditSubTab = 'board' | 'refactor' | 'rules' | 'dead_code';
type ExploreSubTab = 'hotspots' | 'tour' | 'data_flow';

const SEVERITY_GROUP_ORDER: readonly PreScanFinding['severity'][] = [
  'critical',
  'high',
  'medium',
  'low',
  'info',
];

const SEVERITY_BADGE_CLASS: Record<PreScanFinding['severity'], string> = {
  critical: 'border-status-critical/50 bg-status-critical/15 text-status-critical',
  high: 'border-status-critical/35 bg-status-critical/10 text-status-critical',
  medium: 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired',
  low: 'border-border-subtle bg-bg-elevated text-ink-secondary',
  info: 'border-border-subtle bg-bg-surface text-ink-secondary',
};

function resolveCommonScopePrefix(filePaths: readonly string[]): string | null {
  if (filePaths.length === 0) {
    return null;
  }
  if (filePaths.length === 1) {
    return filePaths[0] ?? null;
  }
  const splitDirs = filePaths.map((fp) => {
    const parts = fp.split('/').filter(Boolean);
    return parts.slice(0, -1);
  });
  const first = splitDirs[0];
  if (!first || first.length === 0) {
    return null;
  }
  const common: string[] = [];
  for (let i = 0; i < first.length; i += 1) {
    const seg = first[i];
    if (seg && splitDirs.every((dirs) => dirs[i] === seg)) {
      common.push(seg);
    } else {
      break;
    }
  }
  return common.length > 0 ? common.join('/') : null;
}

const SKELETON_CODE_WIDTHS = [
  'w-2/5',
  'w-3/5',
  'w-1/2',
  'w-4/5',
  'w-1/3',
  'w-3/4',
  'w-2/3',
  'w-1/2',
] as const;

function CodeWorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex h-full w-full flex-col overflow-hidden bg-bg-canvas"
    >
      <span className="sr-only">Loading code reader</span>
      <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-surface px-3">
        <div className="ce-skeleton-shimmer h-4 w-44 rounded" />
        <div className="flex items-center gap-2">
          <div className="ce-skeleton-shimmer h-5 w-16 rounded" />
          <div className="ce-skeleton-shimmer h-5 w-20 rounded" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-4 p-4">
        <div className="flex w-8 shrink-0 flex-col gap-2.5">
          {SKELETON_CODE_WIDTHS.map((_, idx) => (
            <div key={idx} className="ce-skeleton-shimmer h-3 w-full rounded" />
          ))}
        </div>
        <div className="flex flex-1 flex-col gap-2.5">
          {SKELETON_CODE_WIDTHS.map((widthClass, idx) => (
            <div key={idx} className={`ce-skeleton-shimmer h-3 rounded ${widthClass}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

function DiagramCanvasSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex h-full w-full flex-col overflow-hidden bg-bg-canvas"
    >
      <span className="sr-only">Loading Architecture Diagram renderer…</span>
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-surface px-3">
        <div className="ce-skeleton-shimmer h-7 w-72 rounded-md" />
        <div className="flex items-center gap-2">
          <div className="ce-skeleton-shimmer h-7 w-20 rounded-md" />
          <div className="ce-skeleton-shimmer h-7 w-28 rounded-md" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center gap-6 p-8">
        <div className="ce-skeleton-shimmer h-20 w-36 rounded-md border border-border-subtle" />
        <div className="ce-skeleton-shimmer h-24 w-40 rounded-md border border-border-subtle" />
        <div className="ce-skeleton-shimmer h-20 w-36 rounded-md border border-border-subtle" />
      </div>
    </div>
  );
}

function ReplayShowcaseSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex h-full w-full flex-col overflow-hidden bg-bg-canvas"
    >
      <span className="sr-only">Loading Static Replay showcase…</span>
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-surface px-4">
        <div className="ce-skeleton-shimmer h-5 w-52 rounded" />
        <div className="ce-skeleton-shimmer h-7 w-24 rounded-md" />
      </div>
      <div className="grid min-h-0 flex-1 gap-4 p-4 md:grid-cols-2">
        <div className="ce-skeleton-shimmer h-full min-h-48 rounded-md border border-border-subtle" />
        <div className="ce-skeleton-shimmer h-full min-h-48 rounded-md border border-border-subtle" />
      </div>
    </div>
  );
}

export interface AppProps {
  /** Optional injected Zustand store instance for isolated integration testing. */
  store?: WorkbenchStore;
  /** Whether to run a non-blocking Ollama connectivity probe on mount (default: true). */
  autoProbe?: boolean;
}

export function App({ store = useWorkbenchStore, autoProbe = true }: AppProps = {}) {
  const theme = store((s) => s.theme);
  const toggleTheme = store((s) => s.toggleTheme);

  const mode = store((s) => s.mode);
  const selectedModel = store((s) => s.selectedModel);
  const diagnostics = store((s) => s.diagnostics);
  const isBenchmarking = store((s) => s.isBenchmarking);
  const llmProvider = store((s) => s.llmProvider);
  const setMode = store((s) => s.setMode);
  const setSelectedModel = store((s) => s.setSelectedModel);
  const probeOllama = store((s) => s.probeOllama);
  const runOllamaBenchmark = store((s) => s.runOllamaBenchmark);

  const repoIndex = store((s) => s.repoIndex);
  const fileContents = store((s) => s.fileContents);
  const cachedRepos = store((s) => s.cachedRepos);
  const activeDirectoryHandle = store((s) => s.activeDirectoryHandle);
  const isIndexing = store((s) => s.isIndexing);
  const indexingProgress = store((s) => s.indexingProgress);
  const indexingError = store((s) => s.indexingError);
  const ingestionModalOpen = store((s) => s.ingestionModalOpen);
  const diagnosticsOpen = store((s) => s.diagnosticsOpen);
  const setIngestionModalOpen = store((s) => s.setIngestionModalOpen);
  const setDiagnosticsOpen = store((s) => s.setDiagnosticsOpen);
  const hydrateCachedRepos = store((s) => s.hydrateCachedRepos);
  const indexPayload = store((s) => s.indexPayload);
  const loadSampleRepoById = store((s) => s.loadSampleRepoById);
  const switchCachedRepo = store((s) => s.switchCachedRepo);
  const resyncActiveFolder = store((s) => s.resyncActiveFolder);
  const purgeAllCaches = store((s) => s.purgeAllCaches);

  const selectedFilePath = store((s) => s.selectedFilePath);
  const highlightedRange = store((s) => s.highlightedRange);
  const scrollToLine = store((s) => s.scrollToLine);
  const blastRadiusResult = store((s) => s.blastRadiusResult);
  const highlightedTreePaths = store((s) => s.highlightedTreePaths);
  const callerResults = store((s) => s.callerResults);
  const loadingCallersFor = store((s) => s.loadingCallersFor);
  const callerErrors = store((s) => s.callerErrors);
  const leftTab = store((s) => s.leftTab);
  const centerTab = store((s) => s.centerTab);
  const setLeftTab = store((s) => s.setLeftTab);
  const setCenterTab = store((s) => s.setCenterTab);
  const selectFile = store((s) => s.selectFile);
  const jumpToCitation = store((s) => s.jumpToCitation);
  const jumpToLocation = store((s) => s.jumpToLocation);
  const navigateCitationHistory = store((s) => s.navigateCitationHistory);
  const runBlastRadius = store((s) => s.runBlastRadius);
  const setBlastRadiusResult = store((s) => s.setBlastRadiusResult);
  const setHighlightedTreePaths = store((s) => s.setHighlightedTreePaths);
  const findCallersForSymbol = store((s) => s.findCallersForSymbol);

  const onboardingStepIndex = store((s) => s.onboardingStepIndex);
  const onboardingCompletedPaths = store((s) => s.onboardingCompletedPaths);
  const onboardingBannerActive = store((s) => s.onboardingBannerActive);
  const setOnboardingStepIndex = store((s) => s.setOnboardingStepIndex);
  const toggleOnboardingStepCompleted = store((s) => s.toggleOnboardingStepCompleted);
  const setOnboardingBannerActive = store((s) => s.setOnboardingBannerActive);
  const dismissOnboardingBanner = store((s) => s.dismissOnboardingBanner);

  const diagramFocusPath = store((s) => s.diagramFocusPath);
  const diagramFocusHops = store((s) => s.diagramFocusHops);
  const diagramPreferredKind = store((s) => s.diagramPreferredKind);
  const diagramSequenceEntryPath = store((s) => s.diagramSequenceEntryPath);
  const diagramFocusSyncKey = store((s) => s.diagramFocusSyncKey);
  const openDiagramWithFocus = store((s) => s.openDiagramWithFocus);
  const openSequenceDiagramForFile = store((s) => s.openSequenceDiagramForFile);

  const auditRuleConfig = store((s) => s.auditRuleConfig);
  const localTriageEntries = store((s) => s.localTriageEntries);
  const auditTriageMetadata = store((s) => s.auditTriageMetadata);
  const isAuditTriageRunning = store((s) => s.isAuditTriageRunning);
  const auditTriageProgress = store((s) => s.auditTriageProgress);
  const auditTriageSummary = store((s) => s.auditTriageSummary);
  const auditTriageError = store((s) => s.auditTriageError);
  const updateAuditRuleConfig = store((s) => s.updateAuditRuleConfig);
  const resetAuditRuleConfig = store((s) => s.resetAuditRuleConfig);
  const saveLocalTriage = store((s) => s.saveLocalTriage);
  const runAuditTriage = store((s) => s.runAuditTriage);
  const stopAuditTriage = store((s) => s.stopAuditTriage);

  // Phase 3 WebLLM, Dual-Model Routing, Budgets & Modals
  const webllmStatus = store((s) => s.webllmStatus);
  const webllmLoadedModelId = store((s) => s.webllmLoadedModelId);
  const webllmSelectedModelId = store((s) => s.webllmSelectedModelId);
  const webllmOptedIn = store((s) => s.webllmOptedIn);
  const webllmProgress = store((s) => s.webllmProgress);
  const webllmError = store((s) => s.webllmError);
  const webGpuSupport = store((s) => s.webGpuSupport);
  const isCheckingWebGpu = store((s) => s.isCheckingWebGpu);
  const setWebllmSelectedModelId = store((s) => s.setWebllmSelectedModelId);
  const setWebllmOptedIn = store((s) => s.setWebllmOptedIn);
  const checkWebGpu = store((s) => s.checkWebGpu);
  const loadWebLLMModel = store((s) => s.loadWebLLMModel);
  const unloadWebLLMModel = store((s) => s.unloadWebLLMModel);

  const dualModelRouting = store((s) => s.dualModelRouting);
  const setDualModelRouting = store((s) => s.setDualModelRouting);
  const budgetControls = store((s) => s.budgetControls);
  const lastTokenUsage = store((s) => s.lastTokenUsage);
  const updateBudgetControls = store((s) => s.updateBudgetControls);
  const resetBudgetControls = store((s) => s.resetBudgetControls);

  const settingsOpen = store((s) => s.settingsOpen);
  const exportModalOpen = store((s) => s.exportModalOpen);
  const commandPaletteOpen = store((s) => s.commandPaletteOpen);
  const replayModeOpen = store((s) => s.replayModeOpen);
  const activeReplaySnapshot = store((s) => s.activeReplaySnapshot);
  const setSettingsOpen = store((s) => s.setSettingsOpen);
  const setExportModalOpen = store((s) => s.setExportModalOpen);
  const setCommandPaletteOpen = store((s) => s.setCommandPaletteOpen);
  const setReplayModeOpen = store((s) => s.setReplayModeOpen);
  const openReplayWithSnapshot = store((s) => s.openReplayWithSnapshot);
  const indexSnapshotPayload = store((s) => s.indexSnapshotPayload);

  const [auditSubTab, setAuditSubTab] = useState<AuditSubTab>('board');
  const [exploreSubTab, setExploreSubTab] = useState<ExploreSubTab>('hotspots');
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [ingestionInitialTab, setIngestionInitialTab] = useState<IngestionSourceTab>('samples');
  const [droppedZipFile, setDroppedZipFile] = useState<File | null>(null);
  const [activeAuditFilters, setActiveAuditFilters] = useState<AuditReportFilters | undefined>(
    undefined,
  );
  const auditPanelRef = useRef<HTMLDivElement>(null);

  const threads = store((s) => s.threads);
  const activeThreadId = store((s) => s.activeThreadId);
  const scopePath = store((s) => s.scopePath);
  const isAgentRunning = store((s) => s.isAgentRunning);
  const liveChecklist = store((s) => s.liveChecklist);
  const liveTraceSteps = store((s) => s.liveTraceSteps);
  const liveStreamingContent = store((s) => s.liveStreamingContent);
  const liveCitationHealth = store((s) => s.liveCitationHealth);
  const liveStreamingTurnId = store((s) => s.liveStreamingTurnId);
  const createThread = store((s) => s.createThread);
  const selectThread = store((s) => s.selectThread);
  const deleteThread = store((s) => s.deleteThread);
  const setScopePath = store((s) => s.setScopePath);
  const sendQuestion = store((s) => s.sendQuestion);
  const runSelectionAction = store((s) => s.runSelectionAction);
  const stopAgentGeneration = store((s) => s.stopAgentGeneration);

  useEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  useEffect(() => {
    void hydrateCachedRepos();
    if (autoProbe) {
      void probeOllama();
    }
  }, [autoProbe, hydrateCachedRepos, probeOllama]);

  useEffect(() => {
    setActiveAuditFilters(undefined);
  }, [repoIndex?.repoId]);

  // Warm the lazy CodeMirror chunk as soon as indexing begins or a cached repo loads,
  // keeping CodeMirror completely off the initial landing-page network critical path.
  useEffect(() => {
    if (isIndexing || repoIndex) {
      void loadCodeWorkspaceModule();
    }
  }, [isIndexing, repoIndex]);

  useEffect(() => {
    if (settingsOpen && webGpuSupport === null && !isCheckingWebGpu) {
      void checkWebGpu();
    }
  }, [checkWebGpu, isCheckingWebGpu, settingsOpen, webGpuSupport]);

  const focusFindingsFilter = useCallback(() => {
    setAuditSubTab('board');
    setCenterTab('audit');
    const focusControl = () => {
      const target = auditPanelRef.current?.querySelector<HTMLElement>('select, input');
      target?.focus();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(focusControl);
    } else {
      focusControl();
    }
  }, [setCenterTab]);

  const handleExitReplay = useCallback(() => {
    setReplayModeOpen(false);
    if (store.getState().mode === 'replay') {
      setMode('ollama');
    }
  }, [setMode, setReplayModeOpen, store]);

  useKeyboardShortcuts({
    onToggleCommandPalette: () => {
      setCommandPaletteOpen(!store.getState().commandPaletteOpen);
    },
    onToggleDiagram: () => {
      setCenterTab(store.getState().centerTab === 'diagram' ? 'code' : 'diagram');
    },
    onFocusFindingsFilter: focusFindingsFilter,
    onRunBlastRadius: () => {
      const currentFile = store.getState().selectedFilePath;
      if (currentFile) {
        void runBlastRadius(currentFile);
      }
    },
    onToggleLeftSidebar: () => setLeftCollapsed((prev) => !prev),
    onToggleRightSidebar: () => setRightCollapsed((prev) => !prev),
    onCitationHistoryBack: () => navigateCitationHistory('back'),
    onCitationHistoryForward: () => navigateCitationHistory('forward'),
    onEscape: () => {
      const s = store.getState();
      if (s.isAgentRunning) {
        stopAgentGeneration();
      } else if (s.isAuditTriageRunning) {
        stopAuditTriage();
      } else if (s.commandPaletteOpen) {
        setCommandPaletteOpen(false);
      } else if (s.exportModalOpen) {
        setExportModalOpen(false);
      } else if (s.settingsOpen) {
        setSettingsOpen(false);
      } else if (s.ingestionModalOpen) {
        setIngestionModalOpen(false);
      } else if (s.diagnosticsOpen) {
        setDiagnosticsOpen(false);
      } else if (s.replayModeOpen || s.mode === 'replay') {
        handleExitReplay();
      }
    },
  });

  const handlePaletteAction = useCallback(
    (actionId: CommandPaletteActionId) => {
      const exitReplayIfOpen = () => {
        const s = store.getState();
        if (s.replayModeOpen || s.mode === 'replay') {
          handleExitReplay();
        }
      };
      switch (actionId) {
        case 'toggle_diagram':
          exitReplayIfOpen();
          setCenterTab(store.getState().centerTab === 'diagram' ? 'code' : 'diagram');
          break;
        case 'filter_findings':
          exitReplayIfOpen();
          focusFindingsFilter();
          break;
        case 'run_blast_radius': {
          const currentFile = store.getState().selectedFilePath;
          if (currentFile) {
            exitReplayIfOpen();
            void runBlastRadius(currentFile);
          }
          break;
        }
        case 'toggle_left_sidebar':
          setLeftCollapsed((prev) => !prev);
          break;
        case 'toggle_right_sidebar':
          setRightCollapsed((prev) => !prev);
          break;
        case 'open_export_center':
          if (store.getState().repoIndex) {
            setExportModalOpen(true);
          }
          break;
        case 'open_settings':
          setSettingsOpen(true);
          break;
        case 'open_replay':
          setReplayModeOpen(true);
          break;
        case 'toggle_theme':
          toggleTheme();
          break;
        case 'purge_repo_cache':
          void purgeAllCaches();
          break;
      }
    },
    [
      focusFindingsFilter,
      handleExitReplay,
      purgeAllCaches,
      runBlastRadius,
      setCenterTab,
      setExportModalOpen,
      setReplayModeOpen,
      setSettingsOpen,
      store,
      toggleTheme,
    ],
  );

  const selectedFileMeta = useMemo(
    () => (repoIndex && selectedFilePath ? repoIndex.files[selectedFilePath] : undefined),
    [repoIndex, selectedFilePath],
  );

  const selectedFileContent = useMemo(
    () => (selectedFilePath ? (fileContents[selectedFilePath] ?? null) : null),
    [fileContents, selectedFilePath],
  );

  const selectedFileSymbols = useMemo<readonly CodeSymbol[]>(() => {
    if (!repoIndex || !selectedFilePath) {
      return [];
    }
    return Object.values(repoIndex.symbols)
      .filter((sym) => sym.filePath === selectedFilePath)
      .sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
  }, [repoIndex, selectedFilePath]);

  const selectedFileFindings = useMemo<readonly PreScanFinding[]>(() => {
    if (!repoIndex || !selectedFilePath) {
      return [];
    }
    return repoIndex.preScanFindings.filter((f) => f.filePath === selectedFilePath);
  }, [repoIndex, selectedFilePath]);

  const runtimeCycleFiles = useMemo(() => {
    const members = new Set<string>();
    if (!repoIndex) {
      return members;
    }
    for (const cycle of repoIndex.circularCycles) {
      if (cycle.runtimeCycle) {
        for (const filePath of cycle.paths) {
          members.add(filePath);
        }
      }
    }
    return members;
  }, [repoIndex]);

  const runtimeCycleCount = useMemo(
    () => (repoIndex ? repoIndex.circularCycles.filter((c) => c.runtimeCycle).length : 0),
    [repoIndex],
  );

  const deadCodeReport = useMemo(
    () =>
      repoIndex
        ? findDeadCodeCandidates(repoIndex, fileContents)
        : { unusedExports: [], orphanModules: [], excludedEntryPoints: [] },
    [repoIndex, fileContents],
  );

  const findingCountsByRule = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    if (!repoIndex) {
      return counts;
    }
    for (const finding of repoIndex.preScanFindings) {
      counts[finding.ruleId] = (counts[finding.ruleId] ?? 0) + 1;
    }
    return counts;
  }, [repoIndex]);

  const findingsGroupedBySeverity = useMemo(() => {
    const groups = new Map<PreScanFinding['severity'], PreScanFinding[]>();
    if (!repoIndex) {
      return groups;
    }
    for (const severity of SEVERITY_GROUP_ORDER) {
      const matching = repoIndex.preScanFindings.filter((f) => f.severity === severity);
      if (matching.length > 0) {
        groups.set(severity, matching);
      }
    }
    return groups;
  }, [repoIndex]);

  const onboardingTour = useMemo(
    () => (repoIndex ? buildOnboardingTour(repoIndex, fileContents, { maxSteps: 8 }) : null),
    [repoIndex, fileContents],
  );

  const safeOnboardingStepIndex =
    onboardingTour && onboardingTour.steps.length > 0
      ? Math.min(Math.max(0, onboardingStepIndex), onboardingTour.steps.length - 1)
      : 0;
  const activeOnboardingStep = onboardingTour?.steps[safeOnboardingStepIndex] ?? null;

  const openImportModal = useCallback(() => {
    setDroppedZipFile(null);
    setIngestionInitialTab('samples');
    setIngestionModalOpen(true);
  }, [setIngestionModalOpen]);

  const handleDropZipFile = useCallback(
    (file: File) => {
      setDroppedZipFile(file);
      setIngestionInitialTab('zip');
      setIngestionModalOpen(true);
    },
    [setIngestionModalOpen],
  );

  const openOnboardingStepByIndex = useCallback(
    (nextIndex: number) => {
      const step = onboardingTour?.steps[nextIndex];
      if (!step) return;
      setOnboardingStepIndex(nextIndex);
      setOnboardingBannerActive(true);
      const primary = step.keySymbols[0];
      jumpToLocation(step.filePath, primary?.startLine ?? 1, primary?.endLine ?? primary?.startLine ?? 1);
    },
    [jumpToLocation, onboardingTour, setOnboardingBannerActive, setOnboardingStepIndex],
  );

  const canRunTriage =
    (mode === 'ollama' &&
      diagnostics.status === 'connected' &&
      Boolean(selectedModel ?? diagnostics.models[0]?.name)) ||
    (mode === 'webllm' && Boolean(webllmLoadedModelId));

  const displayedThreads = useMemo<readonly AgentThread[]>(() => {
    if (!isAgentRunning || !liveStreamingTurnId || !activeThreadId) {
      return threads;
    }
    const streamingTurn: AgentTurn = {
      id: liveStreamingTurnId,
      role: 'assistant',
      content: liveStreamingContent,
      createdAt: Date.now(),
      ...(scopePath ? { scopePath } : {}),
      checklist: liveChecklist,
      traceSteps: liveTraceSteps,
      ...(liveCitationHealth ? { citationHealth: liveCitationHealth } : {}),
    };
    return threads.map((thread) =>
      thread.id === activeThreadId && !thread.turns.some((t) => t.id === liveStreamingTurnId)
        ? { ...thread, turns: [...thread.turns, streamingTurn] }
        : thread,
    );
  }, [
    activeThreadId,
    isAgentRunning,
    liveChecklist,
    liveCitationHealth,
    liveStreamingContent,
    liveStreamingTurnId,
    liveTraceSteps,
    scopePath,
    threads,
  ]);

  const getSnippetLines = useCallback(
    (filePath: string, startLine: number, endLine: number) => {
      const content = fileContents[filePath];
      if (content === undefined) {
        return null;
      }
      const lines = content.split(/\r?\n/);
      const safeStart = Math.max(1, startLine);
      const safeEnd = Math.min(lines.length, Math.max(safeStart, endLine));
      return lines.slice(safeStart - 1, safeEnd);
    },
    [fileContents],
  );

  const activeModelLabel = useMemo(() => {
    if (mode === 'ollama') {
      return selectedModel ?? (diagnostics.status === 'connected' ? 'Select model' : 'Ollama offline');
    }
    if (mode === 'webllm') {
      return webllmLoadedModelId ?? 'WebLLM (not loaded)';
    }
    return 'Static Replay';
  }, [diagnostics.status, mode, selectedModel, webllmLoadedModelId]);

  const availableModels = useMemo(
    () => diagnostics.models.map((m) => m.name),
    [diagnostics.models],
  );

  const diagramLlmConfig = useMemo(() => {
    if (mode === 'replay') {
      return { provider: undefined, model: undefined };
    }
    if (mode === 'webllm') {
      return webllmLoadedModelId
        ? { provider: llmProvider, model: webllmLoadedModelId }
        : { provider: llmProvider, model: undefined };
    }
    if (diagnostics.status !== 'connected') {
      return { provider: llmProvider, model: undefined };
    }
    const baseModel = selectedModel ?? diagnostics.models[0]?.name;
    if (!baseModel) {
      return { provider: llmProvider, model: undefined };
    }
    if (dualModelRouting.enabled) {
      const routed = createRoleAwareProvider(llmProvider, baseModel, dualModelRouting);
      return {
        provider: routed.forRole('synthesis'),
        model: routed.resolveModel('synthesis'),
      };
    }
    return { provider: llmProvider, model: baseModel };
  }, [
    diagnostics.models,
    diagnostics.status,
    dualModelRouting,
    llmProvider,
    mode,
    selectedModel,
    webllmLoadedModelId,
  ]);

  const showReplayViewer = replayModeOpen || mode === 'replay';

  const topBarNode = (
    <TopBar
      repos={cachedRepos}
      activeRepoId={repoIndex?.repoId ?? null}
      activeRepoName={repoIndex?.name ?? null}
      onSelectRepo={(repoId) => void switchCachedRepo(repoId)}
      onOpenImport={openImportModal}
      {...(activeDirectoryHandle ? { onResyncFolder: () => void resyncActiveFolder() } : {})}
      onPurgeCache={() => void purgeAllCaches()}
      runtimeMode={showReplayViewer ? 'replay' : mode}
      activeModel={mode === 'webllm' ? webllmLoadedModelId : selectedModel}
      availableModels={mode === 'ollama' ? availableModels : []}
      onSelectMode={setMode}
      {...(mode === 'ollama' ? { onSelectModel: setSelectedModel } : {})}
      connectionStatus={diagnostics.status}
      onOpenQuickJump={() => setCommandPaletteOpen(true)}
      onOpenExport={() => setExportModalOpen(true)}
      onOpenReplay={() => setReplayModeOpen(true)}
      onOpenDiagnostics={() => setDiagnosticsOpen(true)}
      onOpenSettings={() => setSettingsOpen(true)}
      theme={theme}
      onToggleTheme={toggleTheme}
    />
  );

  const leftTreeNode = repoIndex ? (
    <AnnotatedFileTree
      index={repoIndex}
      selectedFilePath={selectedFilePath}
      highlightedPaths={highlightedTreePaths}
      onSelectFile={selectFile}
      onPinScope={(dirPath) => setScopePath(dirPath)}
      className="h-full"
    />
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-4 text-center">
      <FolderOpen className="h-5 w-5 text-ink-secondary" aria-hidden="true" />
      <p className="text-xs font-medium text-ink-primary">No repository loaded</p>
      <p className="text-[11px] leading-relaxed text-ink-secondary">
        Import a local folder, .zip archive, snippet, or sample repo to inspect its AST &amp; call graph.
      </p>
      <button
        type="button"
        onClick={() => setIngestionModalOpen(true)}
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded border border-accent/60 bg-accent/10 px-2.5 text-xs font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent"
      >
        Open / Import Repo…
      </button>
    </div>
  );

  const leftFindingsNode = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-surface px-3 py-2">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
          <AlertTriangle className="h-3.5 w-3.5 text-status-repaired" aria-hidden="true" />
          Findings
        </h2>
        {repoIndex && (
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
            {repoIndex.preScanFindings.length}
          </span>
        )}
      </div>

      {!repoIndex ? (
        <div className="p-3 text-[11px] leading-relaxed text-ink-secondary">
          Load a repository to inspect Stage 1 deterministic pre-scan findings across{' '}
          <code className="font-mono text-ink-primary">SEC-001</code>–
          <code className="font-mono text-ink-primary">ARCH-004</code>.
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
            <dl className="grid grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums">
              <div className="rounded border border-border-subtle bg-bg-canvas px-2 py-1.5">
                <dt className="text-[10px] text-ink-secondary uppercase">Pre-Scan</dt>
                <dd className="text-sm font-semibold text-ink-primary">
                  {repoIndex.preScanFindings.length}
                </dd>
              </div>
              <div className="rounded border border-border-subtle bg-bg-canvas px-2 py-1.5">
                <dt className="text-[10px] text-ink-secondary uppercase">Cycles</dt>
                <dd className="text-sm font-semibold text-status-cycle">{runtimeCycleCount}</dd>
              </div>
            </dl>

            {repoIndex.preScanFindings.length === 0 ? (
              <p className="rounded border border-dashed border-border-subtle bg-bg-surface p-3 text-center text-[11px] text-ink-secondary">
                No pre-scan findings match the active rule configuration.
              </p>
            ) : (
              SEVERITY_GROUP_ORDER.map((severity) => {
                const items = findingsGroupedBySeverity.get(severity);
                if (!items || items.length === 0) {
                  return null;
                }
                return (
                  <section key={severity} aria-label={`${severity} findings`}>
                    <h3 className="mb-1 flex items-center justify-between text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
                      <span>{severity}</span>
                      <span className="font-mono tabular-nums">{items.length}</span>
                    </h3>
                    <ul className="space-y-1">
                      {items.map((finding) => (
                        <li key={finding.id}>
                          <button
                            type="button"
                            onClick={() =>
                              jumpToLocation(finding.filePath, finding.startLine, finding.endLine)
                            }
                            className="flex w-full cursor-pointer flex-col gap-0.5 rounded border border-border-subtle bg-bg-surface px-2 py-1.5 text-left hover:border-accent/60 hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span
                                className={`rounded border px-1 py-0.5 font-mono text-[9px] font-medium uppercase ${SEVERITY_BADGE_CLASS[finding.severity]}`}
                              >
                                {finding.ruleId}
                              </span>
                              <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                                L{finding.startLine}
                              </span>
                            </div>
                            <span className="truncate font-mono text-[10px] text-ink-primary">
                              {finding.filePath}
                            </span>
                            <span className="line-clamp-2 text-[10px] leading-snug text-ink-secondary">
                              {finding.message}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
            )}
          </div>

          <div className="shrink-0 border-t border-border-subtle bg-bg-surface p-2">
            <button
              type="button"
              onClick={() => {
                setAuditSubTab('board');
                setCenterTab('audit');
              }}
              className="inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded border border-accent/60 bg-accent/10 px-2.5 text-[11px] font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span>Open Full Audit Board</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </div>
  );

  const leftBlastNode = repoIndex ? (
    <BlastRadiusPanel
      index={repoIndex}
      activeFilePath={selectedFilePath}
      highlightedPaths={highlightedTreePaths}
      onSelectFile={selectFile}
      onHighlightPaths={setHighlightedTreePaths}
      onOpenDiagramFocus={(targetPath, hops) => openDiagramWithFocus(targetPath, hops)}
      onBlastResultChange={(targetPath, _hops, result) =>
        setBlastRadiusResult(targetPath, result)
      }
    />
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
      <Radar className="h-5 w-5 text-ink-secondary" aria-hidden="true" />
      <p className="text-[11px] leading-relaxed text-ink-secondary">
        Load a repository to compute reverse-BFS blast radius closure (
        <kbd className="rounded border border-border-subtle bg-bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink-primary">
          Ctrl/⌘+B
        </kbd>
        ).
      </p>
    </div>
  );

  const centerCodeNode = repoIndex ? (
    <div className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-bg-canvas">
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {resolvedCodeWorkspace ? (
          (() => {
            const LoadedCodeWorkspace = resolvedCodeWorkspace;
            return (
              <LoadedCodeWorkspace
                filePath={selectedFilePath}
                content={selectedFileContent}
                {...(selectedFileMeta ? { fileMeta: selectedFileMeta } : {})}
                symbols={selectedFileSymbols}
                findings={selectedFileFindings}
                isCircularMember={selectedFilePath ? runtimeCycleFiles.has(selectedFilePath) : false}
                highlightedRange={highlightedRange}
                scrollToLine={scrollToLine}
                theme={theme}
                callerResults={callerResults}
                loadingCallersFor={loadingCallersFor}
                callerErrors={callerErrors}
                onFindCallers={(symbol) => void findCallersForSymbol(symbol)}
                onJumpToCaller={(filePath, line) => jumpToLocation(filePath, line)}
                {...(activeDirectoryHandle
                  ? { onResyncFolder: () => void resyncActiveFolder() }
                  : {})}
                onShowImpactRadius={(filePath) => void runBlastRadius(filePath)}
                onSelectionAction={(request) => void runSelectionAction(request)}
              />
            );
          })()
        ) : (
          <Suspense fallback={<CodeWorkspaceSkeleton />}>
            <LazyCodeWorkspace
              filePath={selectedFilePath}
              content={selectedFileContent}
              {...(selectedFileMeta ? { fileMeta: selectedFileMeta } : {})}
              symbols={selectedFileSymbols}
              findings={selectedFileFindings}
              isCircularMember={selectedFilePath ? runtimeCycleFiles.has(selectedFilePath) : false}
              highlightedRange={highlightedRange}
              scrollToLine={scrollToLine}
              theme={theme}
              callerResults={callerResults}
              loadingCallersFor={loadingCallersFor}
              callerErrors={callerErrors}
              onFindCallers={(symbol) => void findCallersForSymbol(symbol)}
              onJumpToCaller={(filePath, line) => jumpToLocation(filePath, line)}
              {...(activeDirectoryHandle
                ? { onResyncFolder: () => void resyncActiveFolder() }
                : {})}
              onShowImpactRadius={(filePath) => void runBlastRadius(filePath)}
              onSelectionAction={(request) => void runSelectionAction(request)}
            />
          </Suspense>
        )}
      </div>

      {onboardingBannerActive && onboardingTour && activeOnboardingStep && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
          <div className="@container pointer-events-auto w-full max-w-4xl">
            <OnboardingDock
              steps={onboardingTour.steps}
              currentStepIndex={safeOnboardingStepIndex}
              completedPaths={onboardingCompletedPaths}
              onSelectStep={openOnboardingStepByIndex}
              onToggleCompleted={toggleOnboardingStepCompleted}
              onDismiss={dismissOnboardingBanner}
            />
          </div>
        </div>
      )}
    </div>
  ) : null;

  const centerDiagramNode = repoIndex ? (
    <Suspense fallback={<DiagramCanvasSkeleton />}>
      <LazyDiagramCanvas
        index={repoIndex}
        selectedFilePath={selectedFilePath}
        blastRadiusPaths={highlightedTreePaths}
        theme={theme}
        {...(diagramLlmConfig.provider ? { llmProvider: diagramLlmConfig.provider } : {})}
        {...(diagramLlmConfig.model ? { activeModel: diagramLlmConfig.model } : {})}
        mode={mode}
        preferredKind={diagramPreferredKind}
        focusPath={diagramFocusPath}
        focusHops={diagramFocusHops}
        sequenceEntryFilePath={diagramSequenceEntryPath}
        focusSyncKey={diagramFocusSyncKey}
        onOpenFile={selectFile}
        onAskAboutSubsystem={(binding) => {
          const scope = resolveCommonScopePrefix(binding.filePaths);
          setScopePath(scope);
          const label = binding.label || scope || 'selected node';
          const fileSummary =
            binding.filePaths.length > 0 ? binding.filePaths.slice(0, 6).join(', ') : label;
          void sendQuestion(
            `Explain the role, key dependencies, and architectural risks of "${label}" (${fileSummary}). Cite exact file:line locations.`,
          );
        }}
        className="h-full"
      />
    </Suspense>
  ) : (
    <div className="flex h-full w-full min-w-0 items-center justify-center overflow-x-hidden overflow-y-auto p-6">
      <div className="w-full max-w-lg rounded border border-border-subtle bg-bg-surface p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
          <GitBranch className="h-4 w-4 text-accent" aria-hidden="true" />
          Architecture Diagrams
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Load a repository to render interactive Mermaid System Architecture, Module Dependency,
          Sequence, and Data / Type Model diagrams with strict sanitization and AST fallback.
        </p>
      </div>
    </div>
  );

  const auditSubTabs: ReadonlyArray<{ id: AuditSubTab; label: string; count?: number }> = [
    {
      id: 'board',
      label: 'Findings Board',
      ...(repoIndex ? { count: repoIndex.preScanFindings.length } : {}),
    },
    { id: 'refactor', label: 'Refactor Advisor' },
    { id: 'rules', label: 'Audit Rules' },
    {
      id: 'dead_code',
      label: 'Dead Code',
      ...(repoIndex
        ? { count: deadCodeReport.unusedExports.length + deadCodeReport.orphanModules.length }
        : {}),
    },
  ];

  const centerAuditNode = repoIndex ? (
    <div
      ref={auditPanelRef}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg-canvas"
    >
      <div
        role="tablist"
        aria-label="Audit views"
        className="flex h-8 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border-subtle bg-bg-surface px-2"
      >
        {auditSubTabs.map((tab) => {
          const active = tab.id === auditSubTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setAuditSubTab(tab.id)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-2.5 text-[11px] whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                active
                  ? 'border-accent font-medium text-ink-primary'
                  : 'border-transparent text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span className="rounded border border-border-subtle bg-bg-elevated px-1 font-mono text-[10px] tabular-nums">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {auditSubTab === 'board' && (
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {auditTriageError && (
              <div
                role="alert"
                className="shrink-0 border-b border-status-critical/40 bg-status-critical/10 px-3 py-1.5 text-[11px] text-status-critical"
              >
                {auditTriageError}
              </div>
            )}
            {auditTriageSummary && !isAuditTriageRunning && (
              <div
                role="status"
                className="shrink-0 border-b border-border-subtle bg-bg-surface px-3 py-1 font-mono text-[10px] text-ink-secondary tabular-nums"
              >
                Triage complete: {auditTriageSummary.confirmed} confirmed ·{' '}
                {auditTriageSummary.needsReview} needs review ·{' '}
                {auditTriageSummary.falsePositive} false positive ·{' '}
                {auditTriageSummary.deduplicatedCount} deduplicated
                {auditTriageSummary.aborted ? ' (stopped early)' : ''}
              </div>
            )}
            {!canRunTriage && !auditTriageError && (
              <div className="shrink-0 border-b border-border-subtle bg-bg-surface/80 px-3 py-1 text-[11px] text-ink-secondary">
                {mode === 'webllm' ? (
                  <>
                    Load a WebGPU model in{' '}
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="cursor-pointer font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      Settings → Mode B
                    </button>{' '}
                    to enable Stage 2–3 in-browser LLM triage.
                  </>
                ) : (
                  <>
                    Connect local Ollama in{' '}
                    <button
                      type="button"
                      onClick={() => setDiagnosticsOpen(true)}
                      className="cursor-pointer font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      Ollama Diagnostics
                    </button>{' '}
                    to enable Stage 2–3 LLM triage &amp; self-critique.
                  </>
                )}
              </div>
            )}
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
              <FindingsBoard
                key={repoIndex.repoId}
                index={repoIndex}
                findings={repoIndex.preScanFindings}
                triageEntries={localTriageEntries}
                triageMetadata={auditTriageMetadata}
                isTriaging={isAuditTriageRunning}
                triageProgress={auditTriageProgress}
                canRunTriage={canRunTriage}
                onRunTriage={() => void runAuditTriage()}
                onStopTriage={stopAuditTriage}
                onSaveTriage={(finding, decision, note) =>
                  saveLocalTriage(finding, decision, note)
                }
                onJumpToLocation={(fp, startLine, endLine) =>
                  jumpToLocation(fp, startLine, endLine)
                }
                {...(activeAuditFilters ? { initialFilters: activeAuditFilters } : {})}
                onFiltersChange={setActiveAuditFilters}
              />
            </div>
          </div>
        )}

        {auditSubTab === 'refactor' && (
          <RefactoringAdvisorPanel
            index={repoIndex}
            findings={repoIndex.preScanFindings}
            fileContents={fileContents}
            onJumpToFile={(fp, line) => jumpToLocation(fp, line ?? 1)}
            onJumpToSymbol={(fp, _symName, startLine) => jumpToLocation(fp, startLine ?? 1)}
          />
        )}

        {auditSubTab === 'rules' && (
          <AuditRuleManager
            config={auditRuleConfig}
            onConfigChange={(nextConfig) => void updateAuditRuleConfig(nextConfig)}
            onResetDefaults={() => void resetAuditRuleConfig()}
            findingCountsByRule={findingCountsByRule}
          />
        )}

        {auditSubTab === 'dead_code' && (
          <DeadCodeExplorer
            report={deadCodeReport}
            onOpenFile={(fp, line) => jumpToLocation(fp, line ?? 1)}
            onVerifyWithAgent={(payload) => {
              // Keep repo-wide scope unpinned so the agent can search for dynamic/string
              // references to the dead-code candidate across all files.
              setScopePath(null);
              void sendQuestion(payload.prompt);
            }}
          />
        )}
      </div>
    </div>
  ) : (
    <div className="flex h-full w-full min-w-0 items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-lg rounded border border-border-subtle bg-bg-surface p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
          <AlertTriangle className="h-4 w-4 text-status-repaired" aria-hidden="true" />
          Static Audit &amp; Refactoring
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Load a repository to run all 12 deterministic Stage 1 rules, triage findings with local
          Ollama, inspect read-only patch previews, tune custom regex rules, and explore dead code.
        </p>
      </div>
    </div>
  );

  const exploreSubTabs: ReadonlyArray<{ id: ExploreSubTab; label: string }> = [
    { id: 'hotspots', label: 'Hotspot Matrix' },
    { id: 'tour', label: 'Onboarding Tour' },
    { id: 'data_flow', label: 'Data Flow Tracer' },
  ];

  const centerExploreNode = repoIndex ? (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg-canvas">
      <div
        role="tablist"
        aria-label="Explore views"
        className="flex h-8 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border-subtle bg-bg-surface px-2"
      >
        {exploreSubTabs.map((tab) => {
          const active = tab.id === exploreSubTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setExploreSubTab(tab.id)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-2.5 text-[11px] whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                active
                  ? 'border-accent font-medium text-ink-primary'
                  : 'border-transparent text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {exploreSubTab === 'hotspots' && (
          <HotspotMatrix
            index={repoIndex}
            selectedFilePath={selectedFilePath}
            highlightedPaths={highlightedTreePaths}
            onSelectFile={selectFile}
          />
        )}

        {exploreSubTab === 'tour' && (
          <OnboardingTourPanel
            index={repoIndex}
            fileContents={fileContents}
            activeFilePath={selectedFilePath}
            activeStepIndex={safeOnboardingStepIndex}
            completedPaths={onboardingCompletedPaths}
            onActiveStepIndexChange={setOnboardingStepIndex}
            onToggleStepCompleted={toggleOnboardingStepCompleted}
            onOpenStep={(fp, start, end) => {
              setOnboardingBannerActive(true);
              jumpToLocation(fp, start ?? 1, end ?? start ?? 1);
            }}
          />
        )}

        {exploreSubTab === 'data_flow' && (
          <DataFlowTracerPanel
            index={repoIndex}
            fileContents={fileContents}
            activeFilePath={selectedFilePath}
            onJumpToLocation={(fp, start, end) => jumpToLocation(fp, start, end)}
            onOpenDiagram={(_mermaidSource, _title, entryFilePath) => {
              if (entryFilePath) {
                openSequenceDiagramForFile(entryFilePath);
              } else {
                setCenterTab('diagram');
              }
            }}
          />
        )}
      </div>
    </div>
  ) : (
    <div className="flex h-full w-full min-w-0 items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-lg rounded border border-border-subtle bg-bg-surface p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
          <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
          Explore Codebase Intelligence
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Load a repository to inspect the sortable Hotspot Matrix, ranked 5–8 file Onboarding Tour
          &amp; glossary, and interactive route/handler Data Flow Tracer.
        </p>
      </div>
    </div>
  );

  const centerDiffNode = repoIndex ? (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-bg-canvas">
      <ManualDiffExplorer
        key={repoIndex.repoId}
        index={repoIndex}
        fileContents={fileContents}
        onOpenFile={(filePath, line) => jumpToLocation(filePath, line ?? 1)}
        onIndexSnapshot={indexSnapshotPayload}
      />
    </div>
  ) : (
    <div className="flex h-full w-full min-w-0 items-center justify-center overflow-x-hidden overflow-y-auto p-6">
      <div className="w-full max-w-lg rounded border border-border-subtle bg-bg-surface p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
          <GitCompareArrows className="h-4 w-4 text-accent" aria-hidden="true" />
          Diff Impact Analyzer
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
          Load a repository to analyze pasted <code className="font-mono text-ink-primary">git diff</code>{' '}
          patches, compare Before/After folder or .zip snapshots, and inspect risk-ranked caller
          hotspots offline.
        </p>
      </div>
    </div>
  );

  const rightAgentNode = (
    <AgentWorkbench
      threads={displayedThreads}
      activeThreadId={activeThreadId}
      {...(repoIndex ? { repoName: repoIndex.name } : {})}
      repoIndex={repoIndex}
      scopePath={scopePath}
      isRunning={isAgentRunning}
      presets={AGENT_PRESETS}
      activeModelLabel={activeModelLabel}
      tokensUsed={lastTokenUsage}
      maxEvidenceTokens={budgetControls.maxEvidenceTokens}
      getSnippetLines={getSnippetLines}
      onSelectThread={selectThread}
      onCreateThread={() => {
        createThread();
      }}
      onDeleteThread={(threadId) => void deleteThread(threadId)}
      onSendPrompt={(prompt, opts) => {
        if (opts?.scopePath !== undefined) {
          setScopePath(opts.scopePath);
        }
        void sendQuestion(prompt, opts?.presetId);
      }}
      onStopGeneration={stopAgentGeneration}
      onClearScope={() => setScopePath(null)}
      onJumpToCitation={jumpToCitation}
    />
  );

  return (
    <>
      {showReplayViewer ? (
        <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg-canvas text-ink-primary">
          {topBarNode}
          <div className="min-h-0 flex-1 overflow-hidden">
            <Suspense fallback={<ReplayShowcaseSkeleton />}>
              <LazyReplayShowcaseViewer
                initialSnapshot={activeReplaySnapshot}
                isHttpsOrigin={diagnostics.isHttpsOrigin}
                theme={theme}
                onExit={handleExitReplay}
                className="h-full"
              />
            </Suspense>
          </div>
        </div>
      ) : !repoIndex ? (
        <div className="flex h-full w-full flex-col overflow-hidden bg-bg-canvas text-ink-primary">
          {topBarNode}
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-bg-canvas">
            {indexingError && (
              <div role="alert" className="mx-auto mt-4 w-full max-w-4xl shrink-0 px-5 sm:px-8">
                <div className="rounded-md border border-status-critical/40 bg-status-critical/10 px-4 py-2 text-xs text-status-critical">
                  {indexingError}
                </div>
              </div>
            )}
            <div className="min-h-0 flex-1">
              <WelcomeCanvas
                onOpenImport={openImportModal}
                onLoadSample={(sampleId) => void loadSampleRepoById(sampleId)}
                onOpenReplay={() => setReplayModeOpen(true)}
                onDropZipFile={handleDropZipFile}
                isLoadingSample={isIndexing}
              />
            </div>
          </main>
        </div>
      ) : (
        <>
          <h1 className="sr-only">{`CodeExplainer Workbench — ${repoIndex.name}`}</h1>
          <WorkbenchShell
            topBar={topBarNode}
            leftTree={leftTreeNode}
            leftFindings={leftFindingsNode}
            leftBlast={leftBlastNode}
            centerCode={centerCodeNode}
            centerDiagram={centerDiagramNode}
            centerAudit={centerAuditNode}
            centerExplore={centerExploreNode}
            centerDiff={centerDiffNode}
            rightAgent={rightAgentNode}
            activeLeftTab={leftTab}
            onLeftTabChange={setLeftTab}
            activeCenterTab={centerTab}
            onCenterTabChange={setCenterTab}
            findingsCount={repoIndex.preScanFindings.length}
            blastCount={blastRadiusResult?.totalImpacted ?? 0}
            leftCollapsed={leftCollapsed}
            onLeftCollapsedChange={setLeftCollapsed}
            rightCollapsed={rightCollapsed}
            onRightCollapsedChange={setRightCollapsed}
            enableSidebarShortcuts={false}
          />
        </>
      )}

      <IngestionModal
        open={ingestionModalOpen}
        onClose={() => {
          setIngestionModalOpen(false);
          setDroppedZipFile(null);
          setIngestionInitialTab('samples');
        }}
        initialTab={ingestionInitialTab}
        initialZipFile={droppedZipFile}
        onConfirmIndex={indexPayload}
        isIndexing={isIndexing}
        progress={indexingProgress}
        error={indexingError}
      />

      <OllamaDiagnosticsDrawer
        open={diagnosticsOpen}
        diagnostics={diagnostics}
        {...(selectedModel ? { selectedModel } : {})}
        ramRecommendations={RAM_TIER_RECOMMENDATIONS}
        isBenchmarkRunning={isBenchmarking}
        onClose={() => setDiagnosticsOpen(false)}
        onRecheck={() => void probeOllama()}
        onSelectModel={setSelectedModel}
        onSelectRamTier={(tier) => setSelectedModel(tier.primaryModel)}
        onRunBenchmark={(modelName) => void runOllamaBenchmark(modelName)}
        onSwitchToWebLLM={() => {
          setMode('webllm');
          setDiagnosticsOpen(false);
          setSettingsOpen(true);
        }}
        onSwitchToReplay={() => {
          setMode('replay');
          setDiagnosticsOpen(false);
          setReplayModeOpen(true);
        }}
      />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        repoIndex={repoIndex}
        cachedRepos={cachedRepos}
        activeRepoId={repoIndex?.repoId ?? null}
        presets={AGENT_PRESETS}
        onJumpToFile={(fp, start, end) => {
          if (store.getState().replayModeOpen || store.getState().mode === 'replay') {
            handleExitReplay();
          }
          if (start !== undefined) {
            jumpToLocation(fp, start, end);
          } else {
            selectFile(fp);
          }
        }}
        onSelectPreset={(preset) => {
          if (preset.prompt) {
            if (store.getState().replayModeOpen || store.getState().mode === 'replay') {
              handleExitReplay();
            }
            void sendQuestion(preset.prompt, preset.id);
          }
        }}
        onSwitchRepo={(repoId) => void switchCachedRepo(repoId)}
        onRunAction={handlePaletteAction}
      />

      <SettingsDrawer
        open={settingsOpen}
        mode={mode}
        onClose={() => setSettingsOpen(false)}
        webllm={{
          webGpuStatus: webGpuSupport,
          checkingWebGpu: isCheckingWebGpu,
          selectedModelId: webllmSelectedModelId,
          loadedModelId: webllmLoadedModelId,
          status: webllmStatus,
          progress: webllmProgress,
          error: webllmError,
          optedIn: webllmOptedIn,
          onOptInChange: setWebllmOptedIn,
          onSelectModel: setWebllmSelectedModelId,
          onLoadModel: (modelId) => void loadWebLLMModel(modelId),
          onUnloadModel: () => void unloadWebLLMModel(),
          onRecheckWebGpu: () => void checkWebGpu(),
        }}
        routing={{
          config: dualModelRouting,
          defaultModel: selectedModel ?? diagnostics.models[0]?.name ?? 'qwen2.5-coder:7b',
          installedModels: diagnostics.models,
          onChange: (next) => setDualModelRouting(next),
        }}
        budgets={{
          mode,
          controls: budgetControls,
          tokensUsed: lastTokenUsage,
          ...(isAgentRunning ? { stepsUsed: liveTraceSteps.length } : {}),
          onChange: (next) => updateBudgetControls(next),
          onReset: resetBudgetControls,
        }}
      />

      {repoIndex && (
        <ExportCenterModal
          open={exportModalOpen}
          index={repoIndex}
          fileContents={fileContents}
          findings={repoIndex.preScanFindings}
          triageEntries={localTriageEntries}
          {...(activeAuditFilters ? { activeFilters: activeAuditFilters } : {})}
          threads={threads}
          onClose={() => setExportModalOpen(false)}
          onPreviewReplay={(snapshot) => openReplayWithSnapshot(snapshot)}
        />
      )}

      <ToastViewport />
    </>
  );
}
