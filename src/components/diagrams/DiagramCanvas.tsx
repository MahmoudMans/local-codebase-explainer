import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Crosshair,
  Download,
  FileCode2,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildAstDiagram,
  downloadDiagramAsMmd,
  downloadPngArtifact,
  downloadSvgArtifact,
  generateValidatedDiagram,
  type DiagramGenerationOptions,
  type DiagramNodeBinding,
  type MermaidParseFn,
} from '@/engine/diagrams';
import type { LlmChatProvider } from '@/engine/llm';
import type { DiagramArtifact, RepoIndex, RuntimeMode } from '@/types';
import {
  applyThemeToMermaidSource,
  buildMermaidConfig,
  computeNeighborNodeMap,
  extractSvgViewSize,
  parseAndSanitizeSvg,
  resolveBindingIdFromElement,
} from './diagramHelpers';

mermaid.initialize(buildMermaidConfig('dark'));

export interface DiagramCanvasProps {
  index: RepoIndex;
  selectedFilePath?: string | null;
  blastRadiusPaths?: ReadonlySet<string>;
  theme?: 'dark' | 'light';
  llmProvider?: LlmChatProvider;
  activeModel?: string;
  mode?: RuntimeMode;
  onOpenFile?: (filePath: string) => void;
  onAskAboutSubsystem?: (binding: DiagramNodeBinding) => void;
  renderMermaidFn?: (id: string, source: string) => Promise<{ svg: string }>;
  mermaidParseFn?: MermaidParseFn;
  initialKind?: DiagramArtifact['kind'];
  preferredKind?: DiagramArtifact['kind'];
  focusPath?: string | null;
  focusHops?: 1 | 2 | 3;
  sequenceEntryFilePath?: string | null;
  focusSyncKey?: number;
  className?: string;
}

type OpenPopover = 'focus' | 'cycles' | 'export' | null;

const DIAGRAM_TABS: ReadonlyArray<{
  kind: DiagramArtifact['kind'];
  label: string;
  compactLabel: string;
}> = [
  { kind: 'system_architecture', label: 'System Architecture', compactLabel: 'Architecture' },
  { kind: 'dependency_graph', label: 'Module Dependency', compactLabel: 'Deps' },
  { kind: 'sequence', label: 'Sequence', compactLabel: 'Sequence' },
  { kind: 'data_model', label: 'Data / Type Model', compactLabel: 'Data' },
];

const HOP_OPTIONS: ReadonlyArray<1 | 2 | 3> = [1, 2, 3];
const DIRECTION_OPTIONS: ReadonlyArray<{ value: 'upstream' | 'downstream' | 'both'; label: string }> = [
  { value: 'upstream', label: 'Upstream' },
  { value: 'downstream', label: 'Downstream' },
  { value: 'both', label: 'Both' },
];

function clampZoom(value: number): number {
  return Math.min(3, Math.max(0.25, Math.round(value * 100) / 100));
}

function defaultRenderMermaid(id: string, source: string, theme: 'dark' | 'light') {
  mermaid.initialize(buildMermaidConfig(theme));
  return mermaid.render(id, applyThemeToMermaidSource(source, theme));
}

function findBindingIdForFile(
  bindings: Record<string, DiagramNodeBinding>,
  filePath: string,
): string | null {
  let fallbackId: string | null = null;
  for (const [id, binding] of Object.entries(bindings)) {
    if (binding.filePaths.length === 1 && binding.filePaths[0] === filePath) {
      return id;
    }
    if (!fallbackId && binding.filePaths.includes(filePath)) {
      fallbackId = id;
    }
  }
  return fallbackId;
}

export function DiagramCanvas({
  index,
  selectedFilePath = null,
  blastRadiusPaths,
  theme = 'dark',
  llmProvider,
  activeModel,
  mode = 'ollama',
  onOpenFile,
  onAskAboutSubsystem,
  renderMermaidFn,
  mermaidParseFn,
  initialKind = 'system_architecture',
  preferredKind,
  focusPath: syncedFocusPath,
  focusHops: syncedFocusHops,
  sequenceEntryFilePath: syncedSequenceEntryPath,
  focusSyncKey = 0,
  className = '',
}: DiagramCanvasProps) {
  const [kind, setKind] = useState<DiagramArtifact['kind']>(preferredKind ?? initialKind);
  const [highlightCycles, setHighlightCycles] = useState(true);
  const [hideTypeOnly, setHideTypeOnly] = useState(false);
  const [focusPath, setFocusPath] = useState<string>(syncedFocusPath ?? '');
  const [hops, setHops] = useState<1 | 2 | 3>(syncedFocusHops ?? 2);
  const [direction, setDirection] = useState<'upstream' | 'downstream' | 'both'>('both');
  const [sequenceEntryPath, setSequenceEntryPath] = useState<string>(
    syncedSequenceEntryPath ?? '',
  );
  const lastAppliedSyncKeyRef = useRef<number>(focusSyncKey);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const focusContainerRef = useRef<HTMLDivElement | null>(null);
  const cyclesContainerRef = useRef<HTMLDivElement | null>(null);
  const exportContainerRef = useRef<HTMLDivElement | null>(null);
  const focusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cyclesTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusPopoverId = useId();
  const cyclesPopoverId = useId();
  const exportMenuId = useId();
  const focusMenuOpenViaKeyboardRef = useRef<'first' | 'last' | null>(null);

  useEffect(() => {
    if (focusSyncKey <= 0 || focusSyncKey === lastAppliedSyncKeyRef.current) {
      return;
    }
    lastAppliedSyncKeyRef.current = focusSyncKey;
    if (preferredKind) {
      setKind(preferredKind);
    }
    if (syncedFocusPath !== undefined) {
      setFocusPath(syncedFocusPath ?? '');
    }
    if (syncedFocusHops !== undefined) {
      setHops(syncedFocusHops);
    }
    if (syncedSequenceEntryPath !== undefined) {
      setSequenceEntryPath(syncedSequenceEntryPath ?? '');
    }
  }, [focusSyncKey, preferredKind, syncedFocusPath, syncedFocusHops, syncedSequenceEntryPath]);

  const [llmArtifactOverride, setLlmArtifactOverride] = useState<{
    key: string;
    artifact: DiagramArtifact;
  } | null>(null);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceStatus, setEnhanceStatus] = useState<string>('');
  const enhanceAbortRef = useRef<AbortController | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNodeIdRef = useRef<string | null>(null);
  selectedNodeIdRef.current = selectedNodeId;
  const pendingFocusSelectPathRef = useRef<string | null>(null);
  const lastNodeClickRef = useRef<{
    boundId: string;
    filePath: string;
    time: number;
    x: number;
    y: number;
  } | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);

  const svgViewportRef = useRef<HTMLDivElement | null>(null);
  const svgMountRef = useRef<HTMLDivElement | null>(null);
  const lastSvgStringRef = useRef<string>('');
  const svgNaturalSizeRef = useRef<{ width: number; height: number }>({ width: 800, height: 500 });
  const renderCounterRef = useRef(0);
  const lastFittedScopeRef = useRef<string | null>(null);

  // Close open popover on outside pointerdown or Escape (returning focus to its trigger)
  useEffect(() => {
    if (!openPopover) return;

    const getContainer = (which: Exclude<OpenPopover, null>) => {
      if (which === 'focus') return focusContainerRef.current;
      if (which === 'cycles') return cyclesContainerRef.current;
      return exportContainerRef.current;
    };

    const getTrigger = (which: Exclude<OpenPopover, null>) => {
      if (which === 'focus') return focusTriggerRef.current;
      if (which === 'cycles') return cyclesTriggerRef.current;
      return exportTriggerRef.current;
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      const container = getContainer(openPopover);
      if (container && target && !container.contains(target)) {
        setOpenPopover(null);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        const trigger = getTrigger(openPopover);
        setOpenPopover(null);
        trigger?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  // Focus first/last Export menu item when opened with Arrow keys
  useEffect(() => {
    if (openPopover !== 'export' || !focusMenuOpenViaKeyboardRef.current) return;
    const items = exportMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (items && items.length > 0) {
      const targetIdx = focusMenuOpenViaKeyboardRef.current === 'last' ? items.length - 1 : 0;
      items[targetIdx]?.focus();
    }
    focusMenuOpenViaKeyboardRef.current = null;
  }, [openPopover]);

  const computeFitTransform = useCallback(
    (inspectorOpen: boolean): { zoom: number; pan: { x: number; y: number } } => {
      const viewport = svgViewportRef.current;
      const nat = svgNaturalSizeRef.current;
      if (
        viewport &&
        viewport.clientWidth > 0 &&
        viewport.clientHeight > 0 &&
        nat.width > 0 &&
        nat.height > 0
      ) {
        const isRightOverlay = inspectorOpen && viewport.clientWidth >= 512;
        const isBottomSheet = inspectorOpen && viewport.clientWidth < 512;
        const inspectorReserveX = isRightOverlay
          ? (viewport.clientWidth >= 840 ? 288 : 256) + 24
          : 0;
        const inspectorReserveY = isBottomSheet
          ? Math.min(220, Math.round(viewport.clientHeight * 0.42))
          : 0;
        const availW = Math.max(160, viewport.clientWidth - inspectorReserveX - 32);
        const availH = Math.max(120, viewport.clientHeight - inspectorReserveY - 32);
        const fitScale = Math.min(availW / nat.width, availH / nat.height, 1.25);
        return {
          zoom: clampZoom(fitScale),
          pan: {
            x: isRightOverlay ? -Math.round(inspectorReserveX / 2) : 0,
            y: isBottomSheet ? -Math.round(inspectorReserveY / 2) : 0,
          },
        };
      }
      return { zoom: 1, pan: { x: 0, y: 0 } };
    },
    [],
  );

  const filePathOptions = useMemo(() => Object.keys(index.files).sort(), [index.files]);
  const blastKey = useMemo(
    () => (blastRadiusPaths ? Array.from(blastRadiusPaths).sort().join('|') : ''),
    [blastRadiusPaths],
  );

  const effectiveFocusPath =
    focusPath && index.files[focusPath]
      ? focusPath
      : '';

  const fitScopeKey = `${kind}::${effectiveFocusPath}::${hops}::${direction}`;

  // Reset pan immediately when diagram mode or focus target switches; auto-fit runs once SVG loads.
  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [kind, effectiveFocusPath]);

  const effectiveSequenceEntry =
    sequenceEntryPath && index.files[sequenceEntryPath]
      ? sequenceEntryPath
      : selectedFilePath && index.files[selectedFilePath]
        ? selectedFilePath
        : undefined;

  const generationOptions = useMemo<DiagramGenerationOptions>(
    () => ({
      dependency: {
        hideTypeOnly,
        highlightCycles,
        focusPath: effectiveFocusPath || undefined,
        hops,
        direction,
        blastRadiusPaths,
      },
      sequence: {
        entryFilePath: effectiveSequenceEntry,
      },
    }),
    [hideTypeOnly, highlightCycles, effectiveFocusPath, hops, direction, blastRadiusPaths, effectiveSequenceEntry],
  );

  const artifactKey = useMemo(
    () =>
      [
        index.repoId,
        index.rootFingerprint,
        kind,
        hideTypeOnly ? '1' : '0',
        highlightCycles ? '1' : '0',
        effectiveFocusPath,
        hops,
        direction,
        blastKey,
        effectiveSequenceEntry ?? '',
      ].join('::'),
    [
      index.repoId,
      index.rootFingerprint,
      kind,
      hideTypeOnly,
      highlightCycles,
      effectiveFocusPath,
      hops,
      direction,
      blastKey,
      effectiveSequenceEntry,
    ],
  );

  const baseArtifact = useMemo(
    () => buildAstDiagram(index, kind, generationOptions),
    [index, kind, generationOptions],
  );

  const activeArtifact =
    llmArtifactOverride && llmArtifactOverride.key === artifactKey
      ? llmArtifactOverride.artifact
      : baseArtifact;

  const neighborMap = useMemo(
    () => computeNeighborNodeMap(activeArtifact.mermaidSource, activeArtifact.nodeBindings),
    [activeArtifact.mermaidSource, activeArtifact.nodeBindings],
  );

  const runtimeCycleFileSet = useMemo(() => {
    const set = new Set<string>();
    for (const cycle of index.circularCycles) {
      if (cycle.runtimeCycle) {
        for (const p of cycle.paths) set.add(p);
      }
    }
    return set;
  }, [index.circularCycles]);

  const showCyclesControl = kind === 'dependency_graph' || index.circularCycles.length > 0;
  const totalCyclesCount = index.circularCycles.length;

  // Abort any in-flight LLM enhancement and release mounted SVG nodes on unmount
  useEffect(() => {
    const mountEl = svgMountRef.current;
    return () => {
      enhanceAbortRef.current?.abort();
      mountEl?.replaceChildren();
      lastSvgStringRef.current = '';
    };
  }, []);

  // Keep inspector synced after double-click 1-hop isolation, or clear missing selection on mode change
  useEffect(() => {
    const pendingPath = pendingFocusSelectPathRef.current;
    if (pendingPath) {
      const matchedId = findBindingIdForFile(activeArtifact.nodeBindings, pendingPath);
      if (matchedId) {
        setSelectedNodeId(matchedId);
        pendingFocusSelectPathRef.current = null;
        return;
      }
    }
    if (selectedNodeId && !Object.prototype.hasOwnProperty.call(activeArtifact.nodeBindings, selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [activeArtifact.nodeBindings, selectedNodeId]);

  const applySelectionHighlights = useCallback(
    (mountEl: HTMLDivElement | null, activeId: string | null) => {
      if (!mountEl) return;
      const svgRoot = mountEl.querySelector('svg');
      if (!svgRoot) return;

      const nodeEls = Array.from(
        svgRoot.querySelectorAll('g.node, [data-node-id], g.actor'),
      );

      const upstreamSet = new Set(activeId ? (neighborMap.upstream[activeId] ?? []) : []);
      const downstreamSet = new Set(activeId ? (neighborMap.downstream[activeId] ?? []) : []);

      for (const el of nodeEls) {
        const boundId = resolveBindingIdFromElement(el, activeArtifact.nodeBindings);
        if (!boundId) continue;

        const binding = activeArtifact.nodeBindings[boundId];
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `Inspect ${binding?.label ?? boundId}`);
        el.setAttribute('data-bound-id', boundId);
        (el as HTMLElement).style.cursor = 'pointer';

        if (!activeId) {
          el.removeAttribute('data-diagram-state');
        } else if (boundId === activeId) {
          el.setAttribute('data-diagram-state', 'selected');
        } else if (upstreamSet.has(boundId) || downstreamSet.has(boundId)) {
          el.setAttribute('data-diagram-state', 'neighbor');
        } else {
          el.setAttribute('data-diagram-state', 'dimmed');
        }
      }
    },
    [activeArtifact.nodeBindings, neighborMap],
  );

  // Render Mermaid diagram safely using DOMParser (never dangerouslySetInnerHTML)
  useEffect(() => {
    let cancelled = false;
    const mountEl = svgMountRef.current;
    renderCounterRef.current += 1;
    const renderId = `ce-mermaid-${renderCounterRef.current}`;

    setIsRendering(true);
    setRenderError(null);
    setExportError(null);

    const runRender = async () => {
      try {
        const renderer = renderMermaidFn
          ? renderMermaidFn
          : (id: string, src: string) => defaultRenderMermaid(id, src, theme);
        const result = await renderer(renderId, activeArtifact.mermaidSource);
        if (cancelled || !mountEl) return;

        const parsedSvg = parseAndSanitizeSvg(result.svg);
        const adoptedSvg = document.importNode(parsedSvg, true);
        const nat = extractSvgViewSize(adoptedSvg);
        // Pin explicit intrinsic pixel dimensions so transform: scale(zoom) is the single source of scaling.
        adoptedSvg.style.maxWidth = 'none';
        adoptedSvg.style.maxHeight = 'none';
        adoptedSvg.style.width = `${nat.width}px`;
        adoptedSvg.style.height = `${nat.height}px`;
        adoptedSvg.setAttribute('width', String(nat.width));
        adoptedSvg.setAttribute('height', String(nat.height));
        svgNaturalSizeRef.current = nat;
        lastSvgStringRef.current = new XMLSerializer().serializeToString(adoptedSvg);
        mountEl.replaceChildren(adoptedSvg);
        applySelectionHighlights(mountEl, selectedNodeId);
        if (lastFittedScopeRef.current !== fitScopeKey) {
          lastFittedScopeRef.current = fitScopeKey;
          const inspectorOpen = Boolean(
            selectedNodeIdRef.current || pendingFocusSelectPathRef.current,
          );
          const fit = computeFitTransform(inspectorOpen);
          setZoom(fit.zoom);
          setPan(fit.pan);
        }
        setIsRendering(false);
      } catch (err) {
        if (cancelled || !mountEl) return;
        mountEl.replaceChildren();
        lastSvgStringRef.current = '';
        setRenderError(err instanceof Error ? err.message : 'Failed to render Mermaid diagram');
        setIsRendering(false);
      }
    };

    void runRender();

    return () => {
      cancelled = true;
    };
  }, [activeArtifact.mermaidSource, renderMermaidFn, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-apply node highlighting whenever selection changes without re-rendering Mermaid
  useEffect(() => {
    applySelectionHighlights(svgMountRef.current, selectedNodeId);
  }, [selectedNodeId, applySelectionHighlights]);

  const focusNodeOneHop = useCallback(
    (boundId: string, primaryFile: string) => {
      if (!primaryFile || !index.files[primaryFile]) return;
      pendingFocusSelectPathRef.current = primaryFile;
      if (kind !== 'dependency_graph') {
        setKind('dependency_graph');
      }
      setFocusPath(primaryFile);
      setHops(1);
      setDirection('both');
      setSelectedNodeId(boundId);
    },
    [index.files, kind],
  );

  const isRapidDoubleClickAtSameSpot = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const last = lastNodeClickRef.current;
      if (!last) return false;
      const hasCoords =
        (event.clientX !== 0 || event.clientY !== 0) && (last.x !== 0 || last.y !== 0);
      if (!hasCoords) return false;
      const elapsed = Date.now() - last.time;
      if (elapsed > 450) return false;
      return Math.hypot(event.clientX - last.x, event.clientY - last.y) <= 10;
    },
    [],
  );

  const handleSvgClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      const nodeEl = target?.closest('g.node, [data-node-id], g.actor');
      if (!nodeEl) return;
      const boundId = resolveBindingIdFromElement(nodeEl, activeArtifact.nodeBindings);
      if (boundId) {
        const primaryFile = activeArtifact.nodeBindings[boundId]?.filePaths[0];
        if (primaryFile && index.files[primaryFile]) {
          lastNodeClickRef.current = {
            boundId,
            filePath: primaryFile,
            time: Date.now(),
            x: event.clientX,
            y: event.clientY,
          };
        } else {
          lastNodeClickRef.current = null;
        }
        setSelectedNodeId(boundId);
      }
    },
    [activeArtifact.nodeBindings, index.files],
  );

  const handleSvgDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      const nodeEl = target?.closest('g.node, [data-node-id], g.actor');
      if (!nodeEl) return;
      const boundId = resolveBindingIdFromElement(nodeEl, activeArtifact.nodeBindings);
      if (!boundId) return;
      const binding = activeArtifact.nodeBindings[boundId];
      const primaryFile = binding?.filePaths[0];
      if (!primaryFile || !index.files[primaryFile]) return;

      lastNodeClickRef.current = null;
      focusNodeOneHop(boundId, primaryFile);
    },
    [activeArtifact.nodeBindings, focusNodeOneHop, index.files],
  );

  const handleInspectorMouseDownCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (isRapidDoubleClickAtSameSpot(event)) {
        event.preventDefault();
      }
    },
    [isRapidDoubleClickAtSameSpot],
  );

  const handleInspectorClickCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (!isRapidDoubleClickAtSameSpot(event)) return;
      const last = lastNodeClickRef.current;
      if (!last) return;
      event.preventDefault();
      event.stopPropagation();
      lastNodeClickRef.current = null;
      focusNodeOneHop(last.boundId, last.filePath);
    },
    [focusNodeOneHop, isRapidDoubleClickAtSameSpot],
  );

  const handleSvgKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target as Element | null;
      const nodeEl = target?.closest('g.node, [data-node-id], g.actor');
      if (!nodeEl) return;
      const boundId = resolveBindingIdFromElement(nodeEl, activeArtifact.nodeBindings);
      if (boundId) {
        event.preventDefault();
        setSelectedNodeId(boundId);
      }
    },
    [activeArtifact.nodeBindings],
  );

  const handleTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
      let nextIdx: number | null = null;
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % DIAGRAM_TABS.length;
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + DIAGRAM_TABS.length) % DIAGRAM_TABS.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = DIAGRAM_TABS.length - 1;
      if (nextIdx === null) return;
      event.preventDefault();
      const tab = DIAGRAM_TABS[nextIdx];
      if (tab) {
        setKind(tab.kind);
        tabRefs.current[nextIdx]?.focus();
      }
    },
    [],
  );

  const handleExportTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        focusMenuOpenViaKeyboardRef.current = event.key === 'ArrowUp' ? 'last' : 'first';
        setOpenPopover('export');
      }
    },
    [],
  );

  const handleExportMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const items = Array.from(
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      );
      if (items.length === 0) return;
      const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(currentIdx + 1) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[(currentIdx - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    },
    [],
  );

  const handleFit = useCallback(() => {
    const fit = computeFitTransform(Boolean(selectedNodeIdRef.current));
    setZoom(fit.zoom);
    setPan(fit.pan);
  }, [computeFitTransform]);

  const handleResetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      if (target?.closest('g.node, [data-node-id], g.actor, button, select, input, label, [role="dialog"], [role="menu"]')) {
        return;
      }
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: pan.x,
        originY: pan.y,
      };
    },
    [pan.x, pan.y],
  );

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPan({
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    });
  }, []);

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }, []);

  const handleEnhanceWithLlm = useCallback(async () => {
    if (!llmProvider || !activeModel || mode === 'replay') return;
    enhanceAbortRef.current?.abort();
    const controller = new AbortController();
    enhanceAbortRef.current = controller;

    setEnhancing(true);
    setEnhanceStatus('Preparing diagram prompt…');
    try {
      const enhanced = await generateValidatedDiagram({
        index,
        kind,
        mode,
        llmProvider,
        model: activeModel,
        options: generationOptions,
        mermaidParseFn,
        signal: controller.signal,
        onProgress: setEnhanceStatus,
      });
      if (!controller.signal.aborted) {
        setLlmArtifactOverride({ key: artifactKey, artifact: enhanced });
      }
    } finally {
      if (!controller.signal.aborted) {
        setEnhancing(false);
        setEnhanceStatus('');
      }
    }
  }, [llmProvider, activeModel, mode, index, kind, generationOptions, mermaidParseFn, artifactKey]);

  const handleCancelEnhance = useCallback(() => {
    enhanceAbortRef.current?.abort();
    enhanceAbortRef.current = null;
    setEnhancing(false);
    setEnhanceStatus('');
  }, []);

  const handleExportMmd = useCallback(() => {
    setExportError(null);
    setOpenPopover(null);
    downloadDiagramAsMmd(activeArtifact);
  }, [activeArtifact]);

  const handleExportSvg = useCallback(() => {
    setExportError(null);
    setOpenPopover(null);
    if (!lastSvgStringRef.current) {
      setExportError('No rendered SVG available to export yet.');
      return;
    }
    try {
      downloadSvgArtifact(lastSvgStringRef.current, activeArtifact);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'SVG export failed');
    }
  }, [activeArtifact]);

  const handleExportPng = useCallback(async () => {
    setExportError(null);
    setOpenPopover(null);
    if (!lastSvgStringRef.current) {
      setExportError('No rendered SVG available to export yet.');
      return;
    }
    try {
      await downloadPngArtifact(lastSvgStringRef.current, activeArtifact, {
        scale: 2,
        backgroundColor: theme === 'dark' ? '#090c11' : '#ffffff',
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PNG export failed');
    }
  }, [activeArtifact, theme]);

  const selectedBinding = selectedNodeId ? activeArtifact.nodeBindings[selectedNodeId] ?? null : null;
  const selectedUpstream = selectedNodeId ? (neighborMap.upstream[selectedNodeId] ?? []) : [];
  const selectedDownstream = selectedNodeId ? (neighborMap.downstream[selectedNodeId] ?? []) : [];
  const canEnhanceWithLlm = Boolean(llmProvider && activeModel && mode !== 'replay');
  const zoomPercent = Math.round(zoom * 100);

  const hudGlassStyle = {
    backgroundColor: theme === 'dark' ? 'rgba(20, 27, 38, 0.84)' : 'rgba(255, 255, 255, 0.86)',
  } as const;

  const viewportGridStyle = {
    backgroundImage:
      theme === 'dark'
        ? 'radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)'
        : 'radial-gradient(rgba(15, 23, 42, 0.10) 1px, transparent 1px)',
    backgroundSize: '20px 20px',
  } as const;

  const statusBadge = (() => {
    switch (activeArtifact.validationStatus) {
      case 'llm_valid':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 text-[11px] font-medium text-status-verified">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            <span>LLM Valid</span>
          </span>
        );
      case 'llm_repaired':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-status-repaired/40 bg-status-repaired/10 px-2 py-0.5 text-[11px] font-medium text-status-repaired tabular-nums">
            <Wrench className="h-3 w-3" aria-hidden="true" />
            <span>LLM Repaired ({activeArtifact.repairAttempts})</span>
          </span>
        );
      case 'ast_fallback':
      default:
        return (
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border-subtle bg-bg-elevated px-2 py-0.5 text-[11px] font-medium text-status-unverified">
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span>AST Grounded</span>
          </span>
        );
    }
  })();

  const selectedHasBlast = Boolean(
    selectedBinding && blastRadiusPaths && selectedBinding.filePaths.some((fp) => blastRadiusPaths.has(fp)),
  );
  const selectedHasCycle = Boolean(
    selectedBinding && selectedBinding.filePaths.some((fp) => runtimeCycleFileSet.has(fp)),
  );

  const hasActiveFocusIndicator =
    Boolean(effectiveFocusPath) || (kind === 'sequence' && Boolean(sequenceEntryPath));

  return (
    <section
      aria-label="Architecture Diagram Canvas"
      className={`@container flex h-full min-h-0 flex-col bg-bg-canvas text-ink-primary ${className}`}
    >
      {/* Single Sleek Control Bar: Segmented Mode Pills + Popovers + LLM Enhance */}
      <header className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1.5 border-b border-border-subtle bg-bg-surface px-2 py-1.5 @[620px]:flex-nowrap @[700px]:gap-x-2 @[700px]:px-3">
        <div
          role="tablist"
          aria-label="Diagram mode"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border-subtle bg-bg-canvas p-0.5"
        >
          {DIAGRAM_TABS.map((tab, idx) => {
            const active = tab.kind === kind;
            return (
              <button
                key={tab.kind}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tab.label}
                title={tab.label}
                onClick={() => setKind(tab.kind)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`whitespace-nowrap rounded px-1.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[680px]:px-2 @[920px]:px-2.5 ${
                  active
                    ? 'border border-border-subtle bg-bg-surface text-ink-primary shadow-[var(--ce-shadow-sm)] dark:bg-bg-elevated'
                    : 'border border-transparent bg-transparent text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <span className="hidden @[920px]:inline">{tab.label}</span>
                <span className="@[920px]:hidden">{tab.compactLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1 @[700px]:gap-1.5">
          {/* Focus Subgraph Popover */}
          <div ref={focusContainerRef} className="relative">
            <button
              ref={focusTriggerRef}
              type="button"
              aria-label="Focus Subgraph"
              title="Focus Subgraph"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'focus'}
              aria-controls={openPopover === 'focus' ? focusPopoverId : undefined}
              onClick={() => setOpenPopover((prev) => (prev === 'focus' ? null : 'focus'))}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[700px]:gap-1.5 @[700px]:px-2 ${
                openPopover === 'focus' || hasActiveFocusIndicator
                  ? 'border-accent/60 bg-accent/10 text-ink-primary'
                  : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="hidden @[920px]:inline">Focus Subgraph</span>
              <span className="@[920px]:hidden">Focus</span>
              {hasActiveFocusIndicator && (
                <span
                  aria-label="Focus active"
                  className="h-1.5 w-1.5 rounded-full bg-accent"
                />
              )}
              <ChevronDown className="h-3 w-3 shrink-0 text-ink-secondary" aria-hidden="true" />
            </button>

            {openPopover === 'focus' && (
              <div
                id={focusPopoverId}
                role="dialog"
                aria-label="Focus subgraph options"
                className="ce-popover-surface ce-float-in absolute right-0 top-full z-40 mt-1.5 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-3 rounded-md p-3 text-xs"
              >
                {kind === 'sequence' && filePathOptions.length > 0 && (
                  <div className="flex flex-col gap-1 border-b border-border-subtle pb-2.5">
                    <label
                      htmlFor={`${focusPopoverId}-seq-entry`}
                      className="text-[11px] font-medium text-ink-secondary"
                    >
                      Sequence entry file
                    </label>
                    <select
                      id={`${focusPopoverId}-seq-entry`}
                      aria-label="Sequence entry file"
                      value={effectiveSequenceEntry ?? ''}
                      onChange={(e) => setSequenceEntryPath(e.target.value)}
                      className="w-full rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-[11px] text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <option value="">Auto-detect route/entry</option>
                      {filePathOptions.map((fp) => (
                        <option key={fp} value={fp}>
                          {fp}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`${focusPopoverId}-focus-file`}
                      className="text-[11px] font-medium text-ink-secondary"
                    >
                      Focus file
                    </label>
                    {selectedFilePath &&
                      index.files[selectedFilePath] &&
                      effectiveFocusPath !== selectedFilePath && (
                        <button
                          type="button"
                          onClick={() => {
                            if (kind !== 'dependency_graph') setKind('dependency_graph');
                            setFocusPath(selectedFilePath);
                          }}
                          title={`Focus on ${selectedFilePath}`}
                          className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-primary hover:border-accent hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          Use active file
                        </button>
                      )}
                  </div>
                  <select
                    id={`${focusPopoverId}-focus-file`}
                    aria-label="Focus file"
                    value={effectiveFocusPath}
                    onChange={(e) => {
                      const nextPath = e.target.value;
                      setFocusPath(nextPath);
                      if (nextPath && kind !== 'dependency_graph') {
                        setKind('dependency_graph');
                      }
                    }}
                    className="w-full rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-[11px] text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <option value="">All files (no focus)</option>
                    {filePathOptions.map((fp) => (
                      <option key={fp} value={fp}>
                        {fp}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-ink-secondary">Hop depth</span>
                  <div
                    className="inline-flex items-center rounded border border-border-subtle bg-bg-canvas p-0.5"
                    role="group"
                    aria-label="Hop depth"
                  >
                    {HOP_OPTIONS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        aria-label={`${h} hop`}
                        aria-pressed={hops === h}
                        onClick={() => setHops(h)}
                        className={`rounded px-2 py-0.5 font-mono text-[11px] tabular-nums focus-visible:outline-2 focus-visible:outline-accent ${
                          hops === h
                            ? 'bg-accent/15 font-medium text-ink-primary'
                            : 'text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
                        }`}
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-secondary">Direction</span>
                  <div
                    className="grid grid-cols-3 gap-1 rounded border border-border-subtle bg-bg-canvas p-0.5"
                    role="group"
                    aria-label="Focus direction"
                  >
                    {DIRECTION_OPTIONS.map((dir) => (
                      <button
                        key={dir.value}
                        type="button"
                        aria-pressed={direction === dir.value}
                        onClick={() => setDirection(dir.value)}
                        className={`rounded px-2 py-1 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                          direction === dir.value
                            ? 'bg-accent/15 text-ink-primary'
                            : 'text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
                        }`}
                      >
                        {dir.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-border-subtle pt-2">
                  <span className="text-[11px] text-ink-secondary">
                    Tip: double-click a node
                  </span>
                  <button
                    type="button"
                    aria-label="Clear focus"
                    disabled={!effectiveFocusPath}
                    onClick={() => setFocusPath('')}
                    className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-bg-elevated disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    <span>Clear Focus</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Cycles & Type-Only Popover */}
          {showCyclesControl && (
            <div ref={cyclesContainerRef} className="relative">
              <button
                ref={cyclesTriggerRef}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={openPopover === 'cycles'}
                aria-controls={openPopover === 'cycles' ? cyclesPopoverId : undefined}
                onClick={() => setOpenPopover((prev) => (prev === 'cycles' ? null : 'cycles'))}
                className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[700px]:gap-1.5 @[700px]:px-2 ${
                  openPopover === 'cycles' || (highlightCycles && totalCyclesCount > 0)
                    ? 'border-status-cycle/50 bg-status-cycle/10 text-status-cycle'
                    : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
                }`}
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Cycles</span>
                {totalCyclesCount > 0 && (
                  <span className="rounded bg-status-cycle/15 px-1 font-mono text-[10px] tabular-nums">
                    {totalCyclesCount}
                  </span>
                )}
                {hideTypeOnly && (
                  <span
                    aria-label="Type-only edges hidden"
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                  />
                )}
                <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>

              {openPopover === 'cycles' && (
                <div
                  id={cyclesPopoverId}
                  role="dialog"
                  aria-label="Cycle display options"
                  className="ce-popover-surface ce-float-in absolute right-0 top-full z-40 mt-1.5 flex w-60 max-w-[calc(100vw-1.5rem)] flex-col gap-2 rounded-md p-2.5 text-xs"
                >
                  <button
                    type="button"
                    aria-pressed={highlightCycles}
                    onClick={() => setHighlightCycles((prev) => !prev)}
                    className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                      highlightCycles
                        ? 'border-status-cycle/50 bg-status-cycle/10 text-status-cycle'
                        : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
                    }`}
                  >
                    <span>Highlight Cycles</span>
                    <span className="font-mono text-[10px] uppercase">
                      {highlightCycles ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={hideTypeOnly}
                    onClick={() => setHideTypeOnly((prev) => !prev)}
                    className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                      hideTypeOnly
                        ? 'border-accent bg-accent/15 text-ink-primary'
                        : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
                    }`}
                  >
                    <span>Hide Type-Only</span>
                    <span className="font-mono text-[10px] uppercase">
                      {hideTypeOnly ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  {kind !== 'dependency_graph' && (
                    <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-2 text-[11px] text-ink-secondary">
                      <span>Applies to Module Dependency view.</span>
                      <button
                        type="button"
                        onClick={() => {
                          setKind('dependency_graph');
                          setOpenPopover(null);
                        }}
                        className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-left font-medium text-ink-primary hover:border-accent hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        Switch to Module Dependency
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Enhance with Local LLM (swaps to compact Stop while in flight; full progress lives in canvas HUD) */}
          {canEnhanceWithLlm &&
            (enhancing ? (
              <button
                type="button"
                aria-label="Cancel LLM enhancement"
                title={enhanceStatus || 'Cancel LLM enhancement'}
                onClick={handleCancelEnhance}
                className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-status-critical/50 bg-status-critical/10 px-2 text-[11px] font-medium text-status-critical hover:bg-status-critical/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                <Square className="h-2.5 w-2.5 shrink-0 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                aria-label="Enhance with Local LLM"
                title="Enhance with Local LLM"
                onClick={() => void handleEnhanceWithLlm()}
                className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-accent/40 bg-accent/10 px-1.5 text-[11px] font-medium text-ink-primary transition-colors hover:border-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[700px]:gap-1.5 @[700px]:px-2"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="hidden @[960px]:inline">Enhance with Local LLM</span>
                <span className="@[960px]:hidden">Enhance</span>
              </button>
            ))}

          {/* Export Menu */}
          <div ref={exportContainerRef} className="relative">
            <button
              ref={exportTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={openPopover === 'export'}
              aria-controls={openPopover === 'export' ? exportMenuId : undefined}
              onClick={() => setOpenPopover((prev) => (prev === 'export' ? null : 'export'))}
              onKeyDown={handleExportTriggerKeyDown}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[700px]:gap-1.5 @[700px]:px-2 ${
                openPopover === 'export'
                  ? 'border-accent/60 bg-bg-elevated text-ink-primary'
                  : 'border-border-subtle bg-bg-canvas text-ink-primary hover:bg-bg-elevated'
              }`}
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
              <span>Export</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-ink-secondary" aria-hidden="true" />
            </button>

            {openPopover === 'export' && (
              <div
                ref={exportMenuRef}
                id={exportMenuId}
                role="menu"
                aria-label="Export diagram"
                onKeyDown={handleExportMenuKeyDown}
                className="ce-popover-surface ce-float-in absolute right-0 top-full z-40 mt-1.5 w-40 rounded-md py-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportSvg}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <Download className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  <span>Export SVG</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportPng()}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  <span>Export PNG</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportMmd}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left font-mono text-xs text-ink-primary hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  <span>Export .mmd</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Canvas + Floating Node Inspector Overlay (zero viewport shift on click) */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Interactive Pan/Zoom Dot-Grid SVG Viewport */}
        <div
          ref={svgViewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={viewportGridStyle}
          className="relative flex-1 min-h-[240px] overflow-hidden bg-bg-canvas select-none cursor-grab active:cursor-grabbing"
        >
          {/* Top Canvas HUD Bar: Left Dismissible Focus Pill & Error, Right Enhance Status & Validation Badge */}
          <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              {effectiveFocusPath && kind === 'dependency_graph' && (
                <div
                  data-testid="diagram-focus-pill"
                  style={hudGlassStyle}
                  className="pointer-events-auto ce-popover-surface ce-float-in inline-flex max-w-full items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-primary backdrop-blur-md"
                >
                  <Crosshair className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 truncate font-mono tabular-nums" title={effectiveFocusPath}>
                    Focused: {effectiveFocusPath} ({hops} {hops === 1 ? 'hop' : 'hops'})
                  </span>
                  <button
                    type="button"
                    onClick={() => setFocusPath('')}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border-subtle bg-bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-primary hover:border-accent hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                </div>
              )}

              {exportError && (
                <div
                  role="alert"
                  className="pointer-events-auto flex items-center gap-1.5 rounded border border-status-critical/50 bg-status-critical/10 px-2.5 py-1 text-[11px] font-medium text-status-critical"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{exportError}</span>
                </div>
              )}
            </div>

            <div
              data-testid="diagram-status-hud"
              className="flex shrink-0 items-center gap-1.5"
            >
              {enhancing && (
                <div
                  role="status"
                  style={hudGlassStyle}
                  className="ce-popover-surface inline-flex max-w-64 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-ink-primary backdrop-blur-md"
                >
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" aria-hidden="true" />
                  <span className="truncate">{enhanceStatus || 'Enhancing diagram…'}</span>
                </div>
              )}
              {isRendering && (
                <div
                  style={hudGlassStyle}
                  className="ce-popover-surface inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-ink-secondary backdrop-blur-md"
                >
                  <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                  <span>Rendering…</span>
                </div>
              )}
              <div className="pointer-events-auto">{statusBadge}</div>
            </div>
          </div>

          {renderError ? (
            <div className="flex h-full flex-col gap-2 overflow-auto p-4">
              <div
                role="alert"
                className="flex items-start gap-2 rounded border border-status-critical/50 bg-status-critical/10 px-3 py-2 text-xs text-status-critical"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <div className="font-medium">Diagram render error</div>
                  <div className="mt-0.5 text-ink-secondary">{renderError}</div>
                </div>
              </div>
              <pre className="overflow-auto rounded border border-border-subtle bg-bg-surface p-3 font-mono text-[11px] text-ink-primary">
                <code>{activeArtifact.mermaidSource}</code>
              </pre>
            </div>
          ) : (
            <div
              className="flex h-full w-full items-center justify-center p-4"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
              }}
            >
              <div
                ref={svgMountRef}
                data-testid="diagram-svg-mount"
                onClick={handleSvgClick}
                onDoubleClick={handleSvgDoubleClick}
                onKeyDown={handleSvgKeyDown}
                className="shrink-0 [&_[data-diagram-state=dimmed]]:opacity-25 [&_[data-diagram-state=neighbor]]:opacity-100 [&_[data-diagram-state=selected]]:drop-shadow-[0_0_6px_rgba(96,165,250,0.65)] [&_svg]:block [&_svg]:max-w-none"
              />
            </div>
          )}

          {/* Floating Translucent Spatial HUD Pills (Zoom bottom-left, Legend bottom-right) */}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-end justify-between gap-2">
            {/* Bottom-Left Floating Zoom Pill */}
            <div
              data-testid="diagram-zoom-hud"
              style={hudGlassStyle}
              className="pointer-events-auto ce-popover-surface inline-flex items-center rounded-lg px-1 py-0.5 backdrop-blur-md"
            >
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => clampZoom(z - 0.2))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="diagram-zoom-pct"
                aria-label="Reset zoom to 100%"
                title="Reset zoom to 100%"
                onClick={handleResetZoom}
                className="min-w-[3.25rem] rounded-md px-1.5 py-1 text-center font-mono text-[11px] font-medium text-ink-primary tabular-nums hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                {zoomPercent}%
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => clampZoom(z + 0.2))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span aria-hidden="true" className="mx-1 h-4 w-px bg-border-subtle" />
              <button
                type="button"
                aria-label="Fit diagram"
                title="Fit diagram to viewport"
                onClick={handleFit}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-ink-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                <span>Fit</span>
              </button>
            </div>

            {/* Bottom-Right Floating Legend Pill */}
            <div
              data-testid="diagram-legend-hud"
              style={hudGlassStyle}
              className="pointer-events-auto ce-popover-surface inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2.5 py-1.5 text-[11px] text-ink-secondary backdrop-blur-md"
            >
              <span className="inline-flex items-center gap-1.5 font-medium text-status-cycle">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-status-cycle" />
                <span>Cycle</span>
              </span>
              {kind === 'dependency_graph' && highlightCycles && (
                <span className="inline-flex items-center gap-1.5 font-medium text-status-repaired">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-status-repaired" />
                  <span>Type-only</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 font-medium text-status-critical">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-status-critical" />
                <span>Impacted</span>
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent" />
                <span>Upstream / Downstream</span>
              </span>
              <span aria-hidden="true" className="hidden h-3 w-px bg-border-subtle @[820px]:inline-block" />
              <span className="hidden text-ink-secondary @[820px]:inline">Double-click node to focus 1-hop</span>
            </div>
          </div>
        </div>

        {/* Node Inspector Panel (always floating overlay so clicking never shifts canvas coordinates at any width) */}
        {selectedBinding && (
          <aside
            role="region"
            aria-label="Node Inspector"
            onMouseDownCapture={handleInspectorMouseDownCapture}
            onClickCapture={handleInspectorClickCapture}
            className="ce-drawer-slide ce-popover-surface absolute inset-x-3 bottom-3 z-30 flex max-h-[45%] flex-col gap-3 overflow-y-auto rounded-lg bg-bg-surface p-3 @lg:inset-x-auto @lg:right-3 @lg:top-12 @lg:bottom-auto @lg:max-h-[calc(100%-6.75rem)] @lg:w-64 @[840px]:w-72"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-ink-primary">
                  {selectedBinding.label}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {selectedBinding.role && (
                    <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                      {selectedBinding.role}
                    </span>
                  )}
                  {selectedHasCycle && (
                    <span className="inline-flex items-center gap-0.5 rounded border border-status-cycle/40 bg-status-cycle/10 px-1.5 py-0.5 text-[10px] font-medium text-status-cycle">
                      <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                      Cycle
                    </span>
                  )}
                  {selectedHasBlast && (
                    <span className="inline-flex items-center gap-0.5 rounded border border-status-critical/40 bg-status-critical/10 px-1.5 py-0.5 text-[10px] font-medium text-status-critical">
                      <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
                      Impacted
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close inspector"
                onClick={() => setSelectedNodeId(null)}
                className="rounded p-1 text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Metrics */}
            <dl className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-1.5">
                <dt className="text-[10px] text-ink-secondary">Fan-In</dt>
                <dd
                  data-testid="inspector-fan-in"
                  className="font-mono text-sm font-semibold text-ink-primary tabular-nums"
                >
                  {selectedBinding.fanIn}
                </dd>
              </div>
              <div className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-1.5">
                <dt className="text-[10px] text-ink-secondary">Fan-Out</dt>
                <dd
                  data-testid="inspector-fan-out"
                  className="font-mono text-sm font-semibold text-ink-primary tabular-nums"
                >
                  {selectedBinding.fanOut}
                </dd>
              </div>
              <div className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-1.5">
                <dt className="text-[10px] text-ink-secondary">Findings</dt>
                <dd
                  data-testid="inspector-finding-count"
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    selectedBinding.findingCount > 0 ? 'text-status-critical' : 'text-ink-primary'
                  }`}
                >
                  {selectedBinding.findingCount}
                </dd>
              </div>
            </dl>

            {/* Ask about subsystem trigger */}
            {onAskAboutSubsystem && (
              <button
                type="button"
                onClick={() => onAskAboutSubsystem(selectedBinding)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-accent/60 bg-accent/15 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Ask about this subsystem</span>
              </button>
            )}

            {/* Mapped Files */}
            <div className="flex flex-col gap-1">
              <div className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">
                Mapped Files ({selectedBinding.filePaths.length})
              </div>
              {selectedBinding.filePaths.length === 0 ? (
                <div className="text-xs text-ink-secondary">No internal files bound.</div>
              ) : (
                <ul className="flex flex-col gap-1">
                  {selectedBinding.filePaths.map((filePath) => (
                    <li key={filePath}>
                      <button
                        type="button"
                        onClick={() => onOpenFile?.(filePath)}
                        className="w-full truncate rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-left font-mono text-[11px] text-ink-primary hover:border-accent hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
                        title={filePath}
                      >
                        {filePath}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Connected Neighbors */}
            {(selectedUpstream.length > 0 || selectedDownstream.length > 0) && (
              <div className="flex flex-col gap-2 border-t border-border-subtle pt-2">
                {selectedUpstream.length > 0 && (
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                      <ArrowDownLeft className="h-3 w-3" aria-hidden="true" />
                      <span>Upstream ({selectedUpstream.length})</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selectedUpstream.map((uid) => (
                        <button
                          key={uid}
                          type="button"
                          onClick={() => setSelectedNodeId(uid)}
                          className="max-w-full truncate rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:border-accent hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {activeArtifact.nodeBindings[uid]?.label ?? uid}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedDownstream.length > 0 && (
                  <div>
                    <div className="mb-1 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      <span>Downstream ({selectedDownstream.length})</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selectedDownstream.map((did) => (
                        <button
                          key={did}
                          type="button"
                          onClick={() => setSelectedNodeId(did)}
                          className="max-w-full truncate rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:border-accent hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {activeArtifact.nodeBindings[did]?.label ?? did}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
