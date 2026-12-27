import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import mermaid from 'mermaid';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FolderOpen,
  GitBranch,
  LogOut,
  MessageSquareText,
  Play,
  ShieldAlert,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react';
import { AgentAnswerRenderer } from '@/components/agent';
import {
  applyThemeToMermaidSource,
  buildMermaidConfig,
  parseAndSanitizeSvg,
  resolveBindingIdFromElement,
} from '@/components/diagrams/diagramHelpers';
import type { DiagramNodeBinding } from '@/engine/diagrams';
import { validateReplaySnapshot } from '@/engine/replay';
import { MINI_API_REPLAY_SNAPSHOT } from '@/samples/miniApiReplaySnapshot';
import type { ReplaySnapshot } from '@/types';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  flowchart: { htmlLabels: false },
});

export type ReplayTab = 'qa' | 'diagrams' | 'findings' | 'files';

export interface ReplayShowcaseViewerProps {
  initialSnapshot?: ReplaySnapshot;
  isHttpsOrigin?: boolean;
  theme?: 'dark' | 'light';
  onExit?: () => void;
  renderMermaidFn?: (id: string, source: string) => Promise<{ svg: string }>;
  className?: string;
}

interface ActiveSnippetSelection {
  filePath: string;
  startLine: number;
  endLine: number;
  label?: string;
}

const REPLAY_TABS: ReadonlyArray<{ id: ReplayTab; label: string; Icon: typeof MessageSquareText }> = [
  { id: 'qa', label: 'Recorded Q&A', Icon: MessageSquareText },
  { id: 'diagrams', label: 'Diagrams', Icon: GitBranch },
  { id: 'findings', label: 'Findings', Icon: ShieldAlert },
  { id: 'files', label: 'Curated Files', Icon: FolderOpen },
];

const SEVERITY_STYLES: Record<string, string> = {
  critical: 'border-status-critical/50 bg-status-critical/15 text-status-critical',
  high: 'border-status-critical/40 bg-status-critical/10 text-status-critical',
  medium: 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired',
  low: 'border-border-subtle bg-bg-elevated text-ink-secondary',
  info: 'border-border-subtle bg-bg-surface text-ink-secondary',
};

function defaultRenderMermaid(id: string, source: string, theme: 'dark' | 'light' = 'dark') {
  mermaid.initialize(buildMermaidConfig(theme));
  return mermaid.render(id, applyThemeToMermaidSource(source, theme));
}

function renderCodeLineWithRedactions(text: string) {
  const parts = text.split(/(\[REDACTED:[A-Z_]+\])/g);
  if (parts.length === 1) {
    return text || ' ';
  }
  return parts.map((part, idx) =>
    /^\[REDACTED:[A-Z_]+\]$/.test(part) ? (
      <span
        key={idx}
        className="rounded border border-status-repaired/50 bg-status-repaired/15 px-1 font-semibold text-status-repaired"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function readUploadedFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read selected JSON file.'));
    reader.readAsText(file);
  });
}

function formatLineBadge(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

export function ReplayShowcaseViewer({
  initialSnapshot = MINI_API_REPLAY_SNAPSHOT,
  isHttpsOrigin,
  theme = 'dark',
  onExit,
  renderMermaidFn,
  className = '',
}: ReplayShowcaseViewerProps) {
  const tabIdPrefix = useId();
  const [snapshot, setSnapshot] = useState<ReplaySnapshot>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<ReplayTab>('qa');
  const [importError, setImportError] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<number, boolean>>({ 0: true });

  // Diagram viewer state
  const [activeDiagramIndex, setActiveDiagramIndex] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [diagramError, setDiagramError] = useState<string | null>(null);
  const svgMountRef = useRef<HTMLDivElement | null>(null);
  const renderCounterRef = useRef(0);

  // Snippet Reader state
  const sampleFilePaths = useMemo(
    () => Object.keys(snapshot.sampleFiles).sort(),
    [snapshot.sampleFiles],
  );
  const [snippetSelection, setSnippetSelection] = useState<ActiveSnippetSelection | null>(() => {
    const firstFile = Object.keys(initialSnapshot.sampleFiles).sort()[0];
    return firstFile ? { filePath: firstFile, startLine: 1, endLine: 1 } : null;
  });
  const [snippetJumpSeq, setSnippetJumpSeq] = useState(0);

  const effectiveIsHttps =
    isHttpsOrigin ?? (typeof window !== 'undefined' && window.location.protocol === 'https:');

  useEffect(() => {
    setSnapshot(initialSnapshot);
    setActiveDiagramIndex(0);
    setSelectedNodeId(null);
    setImportError(null);
    const first = Object.keys(initialSnapshot.sampleFiles).sort()[0];
    setSnippetSelection(first ? { filePath: first, startLine: 1, endLine: 1 } : null);
  }, [initialSnapshot]);

  const activeDiagram = snapshot.diagrams[activeDiagramIndex] ?? snapshot.diagrams[0] ?? null;

  const diagramNodeBindings = useMemo<Record<string, DiagramNodeBinding>>(() => {
    const map: Record<string, DiagramNodeBinding> = {};
    if (!activeDiagram) return map;
    for (const [nodeId, filePaths] of Object.entries(activeDiagram.nodeMap)) {
      const label =
        filePaths.length === 1
          ? (filePaths[0] ?? nodeId)
          : `${nodeId.replace(/^n_/, '').replace(/_/g, ' ')} (${filePaths.length} files)`;
      map[nodeId] = {
        label,
        filePaths,
        fanIn: 0,
        fanOut: 0,
        findingCount: snapshot.findings.filter((f) => filePaths.includes(f.filePath)).length,
      };
    }
    return map;
  }, [activeDiagram, snapshot.findings]);

  // Render active Mermaid diagram strictly via DOMParser (zero innerHTML / zero dangerouslySetInnerHTML)
  useEffect(() => {
    if (activeTab !== 'diagrams' || !activeDiagram) return;
    let cancelled = false;
    const mountEl = svgMountRef.current;
    renderCounterRef.current += 1;
    const renderId = `ce-replay-mermaid-${renderCounterRef.current}`;
    setDiagramError(null);

    const run = async () => {
      try {
        const renderer =
          renderMermaidFn ?? ((id: string, src: string) => defaultRenderMermaid(id, src, theme));
        const result = await renderer(renderId, activeDiagram.mermaid);
        if (cancelled || !mountEl) return;

        const sanitizedSvg = parseAndSanitizeSvg(result.svg);
        const adopted = document.importNode(sanitizedSvg, true);
        adopted.style.maxWidth = '100%';
        adopted.style.height = 'auto';

        const nodeEls = Array.from(adopted.querySelectorAll('g.node, [data-node-id], g.actor'));
        for (const el of nodeEls) {
          const boundId = resolveBindingIdFromElement(el, diagramNodeBindings);
          if (!boundId) continue;
          const label = el.textContent?.trim() || diagramNodeBindings[boundId]?.label || boundId;
          el.setAttribute('tabindex', '0');
          el.setAttribute('role', 'button');
          el.setAttribute('aria-label', `Inspect ${label}`);
          el.setAttribute('data-bound-id', boundId);
          (el as HTMLElement).style.cursor = 'pointer';
        }

        mountEl.replaceChildren(adopted);
      } catch (err) {
        if (cancelled || !mountEl) return;
        mountEl.replaceChildren();
        setDiagramError(err instanceof Error ? err.message : 'Unable to render diagram.');
      }
    };

    void run();
    return () => {
      cancelled = true;
      mountEl?.replaceChildren();
    };
  }, [activeTab, activeDiagram, diagramNodeBindings, renderMermaidFn, theme]);

  const openSnippet = useCallback(
    (filePath: string, startLine: number, endLine: number, label?: string) => {
      const content = snapshot.sampleFiles[filePath];
      if (content === undefined) return;
      const lineCount = Math.max(1, content.split('\n').length);
      const safeStart = Math.max(1, Math.min(lineCount, Math.floor(startLine)));
      const safeEnd = Math.max(safeStart, Math.min(lineCount, Math.floor(endLine)));
      setSnippetSelection({ filePath, startLine: safeStart, endLine: safeEnd, label });
      setSnippetJumpSeq((prev) => prev + 1);
    },
    [snapshot.sampleFiles],
  );

  useEffect(() => {
    if (!snippetSelection || snippetJumpSeq === 0) return;
    const el = document.querySelector(`[data-testid="replay-snippet-line-${snippetSelection.startLine}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [snippetSelection, snippetJumpSeq]);

  const handleLoadBundled = () => {
    setSnapshot(MINI_API_REPLAY_SNAPSHOT);
    setImportError(null);
    setActiveDiagramIndex(0);
    setSelectedNodeId(null);
    setActiveTab('qa');
    const first = Object.keys(MINI_API_REPLAY_SNAPSHOT.sampleFiles).sort()[0];
    setSnippetSelection(first ? { filePath: first, startLine: 1, endLine: 1 } : null);
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      const text = await readUploadedFileText(file);
      const parsed: unknown = JSON.parse(text);
      const validated = validateReplaySnapshot(parsed);
      setSnapshot(validated);
      setActiveDiagramIndex(0);
      setSelectedNodeId(null);
      setActiveTab('qa');
      const first = Object.keys(validated.sampleFiles).sort()[0];
      setSnippetSelection(first ? { filePath: first, startLine: 1, endLine: 1 } : null);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Selected file is not a valid ReplaySnapshot JSON bundle.',
      );
    }
  };

  const handleSvgClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    const nodeEl = target?.closest('g.node, [data-node-id], g.actor');
    if (!nodeEl) return;
    const boundId =
      nodeEl.getAttribute('data-bound-id') ??
      resolveBindingIdFromElement(nodeEl, diagramNodeBindings);
    if (boundId) {
      setSelectedNodeId(boundId);
    }
  };

  const handleSvgKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target as Element | null;
    const nodeEl = target?.closest('g.node, [data-node-id], g.actor');
    if (!nodeEl) return;
    const boundId =
      nodeEl.getAttribute('data-bound-id') ??
      resolveBindingIdFromElement(nodeEl, diagramNodeBindings);
    if (boundId) {
      event.preventDefault();
      setSelectedNodeId(boundId);
    }
  };

  const selectedSnippetContent = snippetSelection
    ? (snapshot.sampleFiles[snippetSelection.filePath] ?? null)
    : null;
  const selectedSnippetLines = useMemo(
    () => (selectedSnippetContent !== null ? selectedSnippetContent.split('\n') : []),
    [selectedSnippetContent],
  );

  const selectedNodeBinding = selectedNodeId ? (diagramNodeBindings[selectedNodeId] ?? null) : null;
  const runtimeCycleCount = snapshot.circularCycles.filter((c) => c.runtimeCycle).length;

  const handleReplayTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = REPLAY_TABS.findIndex((t) => t.id === activeTab);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIdx = (idx + 1) % REPLAY_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + REPLAY_TABS.length) % REPLAY_TABS.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = REPLAY_TABS.length - 1;
    }
    if (nextIdx === null) return;
    const nextTab = REPLAY_TABS[nextIdx];
    if (!nextTab) return;
    event.preventDefault();
    setActiveTab(nextTab.id);
    document.getElementById(`${tabIdPrefix}-${nextTab.id}`)?.focus();
  };

  return (
    <div
      data-testid="replay-showcase-viewer"
      className={`@container flex h-full w-full max-w-full flex-col overflow-x-hidden overflow-y-auto bg-bg-canvas text-ink-primary @3xl:overflow-hidden ${className}`}
    >
      {/* Top Header */}
      <header className="flex shrink-0 flex-col gap-2.5 border-b border-border-subtle bg-bg-surface px-3 py-3 @2xl:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 text-[11px] font-medium text-status-verified">
              <Play className="h-3 w-3" aria-hidden="true" />
              <span>Static Replay · Zero Setup</span>
            </span>
            <h1 className="truncate text-sm font-semibold text-ink-primary">
              {snapshot.repoName}
            </h1>
            <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 py-0.5 font-mono text-[10px] text-ink-secondary">
              <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
              <span className="break-all">{snapshot.generatedWithModel}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleLoadBundled}
              className="inline-flex items-center gap-1.5 rounded border border-border-subtle bg-bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              Load Bundled mini-api Showcase
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border-subtle bg-bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-accent focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
              <Upload className="h-3 w-3 text-accent" aria-hidden="true" />
              <span>Import .json Snapshot</span>
              <input
                type="file"
                accept="application/json,.json"
                aria-label="Import .json Snapshot"
                onChange={(e) => void handleImportFile(e)}
                className="sr-only"
              />
            </label>
            {onExit && (
              <button
                type="button"
                onClick={onExit}
                className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                <span>Exit Replay</span>
              </button>
            )}
          </div>
        </div>

        <p className="text-xs leading-relaxed text-ink-secondary">{snapshot.repoSummary}</p>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-secondary tabular-nums">
          <span className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5">
            {sampleFilePaths.length} curated files
          </span>
          <span className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5">
            {snapshot.findings.length} findings
          </span>
          <span className="rounded border border-status-cycle/40 bg-status-cycle/10 px-1.5 py-0.5 text-status-cycle">
            {runtimeCycleCount} runtime cycle{runtimeCycleCount === 1 ? '' : 's'}
          </span>
          <span className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5">
            {snapshot.recordedTurns.length} recorded turn{snapshot.recordedTurns.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* HTTPS Mixed-Content Notice */}
        {effectiveIsHttps ? (
          <div
            role="note"
            className="flex items-start gap-2 rounded border border-status-repaired/45 bg-status-repaired/10 px-3 py-2 text-[11px] text-ink-primary"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-repaired" aria-hidden="true" />
            <div className="min-w-0 leading-relaxed">
              <strong className="font-semibold text-status-repaired">HTTPS Mixed-Content Notice:</strong>{' '}
              Hosted <code className="font-mono">https://</code> websites cannot send browser requests to plain{' '}
              <code className="font-mono">http://localhost:11434</code> because browsers block mixed content.
              Mode C Static Replay runs with zero GPU, zero Ollama, and zero external requests — switch to opt-in Mode B WebLLM on desktop WebGPU or run locally for live Ollama queries.
            </div>
          </div>
        ) : (
          <details className="rounded border border-border-subtle bg-bg-canvas px-3 py-1.5 text-[11px] text-ink-secondary">
            <summary className="cursor-pointer font-medium text-ink-primary focus-visible:outline-2 focus-visible:outline-accent">
              HTTPS Mixed-Content Notice — Why Mode C works on phones &amp; hosted pages
            </summary>
            <p className="mt-1.5 leading-relaxed">
              Hosted <code className="font-mono">https://</code> pages block browser requests to plain{' '}
              <code className="font-mono">http://localhost:11434</code> (mixed-content policy). Static Replay bundles pre-sanitized AST graphs, diagrams, findings, and verified <code className="font-mono">file:line</code> citations into one read-only JSON file so anyone can explore with zero setup.
            </p>
          </details>
        )}

        {importError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border border-status-critical/50 bg-status-critical/10 px-3 py-2 text-xs text-status-critical"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{importError}</span>
          </div>
        )}
      </header>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Replay sections"
        onKeyDown={handleReplayTabKeyDown}
        className="flex shrink-0 flex-wrap gap-1 border-b border-border-subtle bg-bg-surface px-3 py-1.5 @2xl:px-4"
      >
        {REPLAY_TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              id={`${tabIdPrefix}-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                active
                  ? 'border-accent bg-accent/15 text-ink-primary'
                  : 'border-transparent text-ink-secondary hover:border-border-subtle hover:bg-bg-elevated hover:text-ink-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Responsive Split Area */}
      <main
        aria-label="Replay workspace"
        className="grid grid-cols-1 gap-3 p-3 @2xl:p-4 @3xl:min-h-0 @3xl:flex-1 @3xl:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] @3xl:overflow-y-auto"
      >
        {/* Left Pane: Active Tab Content */}
        <section className="min-w-0 space-y-3">
          {activeTab === 'qa' && (
            <>
              {snapshot.recordedTurns.length === 0 ? (
                <div className="rounded border border-border-subtle bg-bg-surface p-4 text-xs text-ink-secondary">
                  This snapshot contains no recorded Q&amp;A turns. Explore Diagrams, Findings, or Curated Files.
                </div>
              ) : (
                snapshot.recordedTurns.map((turn, idx) => {
                  const isExpanded = Boolean(expandedTraces[idx]);
                  return (
                    <article
                      key={`${turn.question}-${idx}`}
                      className="min-w-0 rounded-[6px] border border-border-subtle bg-bg-surface"
                    >
                      <header className="border-b border-border-subtle bg-bg-elevated px-3 py-2">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                          Recorded Investigation #{idx + 1}
                        </div>
                        <h2 className="mt-0.5 text-xs font-semibold text-ink-primary break-words">
                          {turn.question}
                        </h2>
                      </header>

                      {/* Collapsible Tool Trace */}
                      {turn.traceSteps.length > 0 && (
                        <div className="border-b border-border-subtle px-3 py-2">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedTraces((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            className="inline-flex w-full items-center gap-1.5 text-left text-[11px] font-medium text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span className="tabular-nums">
                              Tool Trace ({turn.traceSteps.length} step
                              {turn.traceSteps.length === 1 ? '' : 's'})
                            </span>
                          </button>

                          {isExpanded && (
                            <ol className="mt-2 space-y-1.5">
                              {turn.traceSteps.map((step, stepIdx) => (
                                <li
                                  key={`${step.tool}-${stepIdx}`}
                                  className="rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 text-[11px]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <code className="font-mono text-[10px] font-medium text-accent">
                                      {step.tool}
                                    </code>
                                    <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                                      {Math.round(step.durationMs)}ms
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-ink-secondary break-words">
                                    {step.summary}
                                  </p>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}

                      {/* Safe Markdown Narrative */}
                      <div className="px-3 py-2.5 break-words">
                        <AgentAnswerRenderer
                          content={turn.answerMarkdown}
                          disableCitations={true}
                        />
                      </div>

                      {/* Grounded Verified Citations */}
                      {turn.verifiedCitations.length > 0 && (
                        <footer className="border-t border-border-subtle bg-bg-canvas/60 px-3 py-2">
                          <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                            Jump to Verified Citation
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {turn.verifiedCitations.map((citation, citIdx) => {
                              const isRepaired = citation.status === 'repaired';
                              return (
                                <button
                                  key={`${citation.label}-${citIdx}`}
                                  type="button"
                                  onClick={() =>
                                    openSnippet(
                                      citation.filePath,
                                      citation.startLine,
                                      citation.endLine,
                                      citation.label,
                                    )
                                  }
                                  className={`inline-flex max-w-full items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                                    isRepaired
                                      ? 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired hover:bg-status-repaired/20'
                                      : 'border-status-verified/45 bg-status-verified/10 text-status-verified hover:bg-status-verified/20'
                                  }`}
                                >
                                  {isRepaired ? (
                                    <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  ) : (
                                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  )}
                                  <span className="truncate">{citation.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </footer>
                      )}
                    </article>
                  );
                })
              )}
            </>
          )}

          {activeTab === 'diagrams' && (
            <div className="flex min-w-0 flex-col gap-3 rounded-[6px] border border-border-subtle bg-bg-surface p-3">
              {snapshot.diagrams.length === 0 ? (
                <p className="text-xs text-ink-secondary">No diagrams bundled in this snapshot.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {snapshot.diagrams.map((diagram, idx) => (
                      <button
                        key={diagram.id}
                        type="button"
                        aria-pressed={idx === activeDiagramIndex}
                        onClick={() => {
                          setActiveDiagramIndex(idx);
                          setSelectedNodeId(null);
                        }}
                        className={`rounded border px-2.5 py-1 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${
                          idx === activeDiagramIndex
                            ? 'border-accent bg-accent/15 text-ink-primary'
                            : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
                        }`}
                      >
                        {diagram.title}
                      </button>
                    ))}
                  </div>

                  {diagramError ? (
                    <div role="alert" className="rounded border border-status-critical/45 bg-status-critical/10 p-3 text-xs text-status-critical">
                      {diagramError}
                    </div>
                  ) : (
                    <div
                      ref={svgMountRef}
                      onClick={handleSvgClick}
                      onKeyDown={handleSvgKeyDown}
                      className="flex min-h-[120px] w-full items-center justify-center overflow-x-auto rounded border border-border-subtle bg-bg-canvas p-2 @3xl:min-h-[220px]"
                    />
                  )}

                  {/* Clickable node mapping list (always accessible on touch/mobile too) */}
                  {activeDiagram && (
                    <div className="space-y-2 border-t border-border-subtle pt-2">
                      {selectedNodeBinding ? (
                        <div className="rounded border border-accent/40 bg-accent/10 p-2.5 text-xs">
                          <div className="font-semibold text-ink-primary">
                            {selectedNodeBinding.label}
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {selectedNodeBinding.filePaths.map((fp) => (
                              <button
                                key={fp}
                                type="button"
                                disabled={snapshot.sampleFiles[fp] === undefined}
                                onClick={() => openSnippet(fp, 1, 1)}
                                className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 py-0.5 font-mono text-[10px] text-ink-primary hover:border-accent disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent"
                              >
                                <FileCode2 className="h-3 w-3 text-accent" aria-hidden="true" />
                                <span>Open {fp}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-ink-secondary">
                          Click any diagram node above (or pick a mapped node below) to inspect its files:
                        </p>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(activeDiagram.nodeMap).map(([nodeId, files]) => (
                          <button
                            key={nodeId}
                            type="button"
                            onClick={() => setSelectedNodeId(nodeId)}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] focus-visible:outline-2 focus-visible:outline-accent ${
                              selectedNodeId === nodeId
                                ? 'border-accent bg-accent/15 text-ink-primary'
                                : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:border-accent hover:text-ink-primary'
                            }`}
                          >
                            {nodeId} ({files.length})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'findings' && (
            <div className="space-y-2">
              {snapshot.findings.length === 0 ? (
                <div className="rounded border border-border-subtle bg-bg-surface p-4 text-xs text-ink-secondary">
                  No audit findings bundled in this snapshot.
                </div>
              ) : (
                snapshot.findings.map((finding) => {
                  const hasFile = snapshot.sampleFiles[finding.filePath] !== undefined;
                  return (
                    <article
                      key={finding.id}
                      className="rounded-[6px] border border-border-subtle bg-bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              SEVERITY_STYLES[finding.severity] ?? SEVERITY_STYLES.info
                            }`}
                          >
                            {finding.severity}
                          </span>
                          <code className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-primary">
                            {finding.ruleId}
                          </code>
                          <span className="rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5 text-[10px] text-ink-secondary">
                            {finding.triageStatus}
                          </span>
                        </div>
                        {hasFile && (
                          <button
                            type="button"
                            onClick={() =>
                              openSnippet(finding.filePath, finding.startLine, finding.endLine)
                            }
                            className="rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 font-mono text-[10px] text-status-verified tabular-nums hover:bg-status-verified/20 focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            {finding.filePath}:{formatLineBadge(finding.startLine, finding.endLine)}
                          </button>
                        )}
                      </div>
                      <p className="mt-2 text-xs text-ink-primary">{finding.message}</p>
                      {finding.llmExplanation && (
                        <p className="mt-1 text-[11px] text-ink-secondary">
                          {finding.llmExplanation}
                        </p>
                      )}
                      <pre className="mt-2 overflow-x-auto rounded border border-border-subtle bg-bg-canvas p-2 font-mono text-[10px] text-ink-primary">
                        <code>{finding.snippet}</code>
                      </pre>
                    </article>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'files' && (
            <div className="rounded-[6px] border border-border-subtle bg-bg-surface p-2">
              <ul className="space-y-1">
                {sampleFilePaths.map((fp) => {
                  const content = snapshot.sampleFiles[fp] ?? '';
                  const lineCount = content.split('\n').length;
                  const isRedacted = /\[REDACTED:[A-Z_]+\]/.test(content);
                  const active = snippetSelection?.filePath === fp;
                  return (
                    <li key={fp}>
                      <button
                        type="button"
                        onClick={() => openSnippet(fp, 1, 1)}
                        className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-accent ${
                          active
                            ? 'border-accent bg-accent/15 text-ink-primary'
                            : 'border-transparent text-ink-secondary hover:border-border-subtle hover:bg-bg-elevated hover:text-ink-primary'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                          <span className="truncate font-mono text-[11px]">{fp}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                          {isRedacted && (
                            <span className="rounded border border-status-repaired/45 bg-status-repaired/10 px-1 py-0.5 text-status-repaired">
                              redacted
                            </span>
                          )}
                          <span>{lineCount}L</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* Right Pane: Built-in Read-Only Snippet Reader */}
        <section
          aria-label="Read-only snippet reader"
          className="flex min-w-0 flex-col overflow-hidden rounded-[6px] border border-border-subtle bg-bg-surface"
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-elevated px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span
                data-testid="replay-snippet-filepath"
                className="truncate font-mono text-[11px] font-medium text-ink-primary"
              >
                {snippetSelection?.filePath ?? 'No file selected'}
              </span>
            </div>
            {snippetSelection && (
              <span className="rounded border border-status-verified/40 bg-status-verified/10 px-1.5 py-0.5 font-mono text-[10px] text-status-verified tabular-nums">
                {formatLineBadge(snippetSelection.startLine, snippetSelection.endLine)}
              </span>
            )}
          </header>

          {selectedSnippetContent === null ? (
            <div className="p-4 text-xs text-ink-secondary">
              Select a verified citation, diagram node, finding, or curated file to inspect its read-only source lines.
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-auto bg-bg-canvas py-2 font-mono text-[11px] leading-5">
              {selectedSnippetLines.map((lineText, idx) => {
                const lineNum = idx + 1;
                const isHighlighted =
                  snippetSelection !== null &&
                  lineNum >= snippetSelection.startLine &&
                  lineNum <= snippetSelection.endLine;
                return (
                  <div
                    key={lineNum}
                    data-testid={`replay-snippet-line-${lineNum}`}
                    data-highlighted={isHighlighted ? 'true' : 'false'}
                    className={`flex min-w-max px-2 ${
                      isHighlighted
                        ? 'border-l-2 border-status-verified bg-status-verified/15 text-ink-primary'
                        : 'border-l-2 border-transparent text-ink-secondary'
                    }`}
                  >
                    <span className="mr-3 w-8 shrink-0 select-none text-right text-ink-secondary tabular-nums">
                      {lineNum}
                    </span>
                    <span className="whitespace-pre text-ink-primary">
                      {renderCodeLineWithRedactions(lineText)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
