import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileJson,
  FileText,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { pushToast } from '@/components/toast';
import type { AgentThread } from '@/engine/agent';
import type { LocalTriageEntry } from '@/engine/audit/triage';
import {
  downloadTextFile,
  exportAuditReportHtml,
  exportAuditReportJson,
  exportAuditReportMarkdown,
  generateArchitectureMarkdown,
  generateModuleReferenceMarkdown,
  prepareAuditReportData,
  type AuditReportFilters,
} from '@/engine/export';
import { buildSanitizedReplaySnapshot } from '@/engine/replay';
import type { PreScanFinding, ReplaySnapshot, RepoIndex } from '@/types';

export type ExportModalTab = 'architecture' | 'modules' | 'audit' | 'replay';
type AuditFormat = 'markdown' | 'html' | 'json';

export interface ExportCenterModalProps {
  open: boolean;
  index: RepoIndex;
  fileContents: Record<string, string>;
  findings?: readonly PreScanFinding[];
  triageEntries?: readonly LocalTriageEntry[];
  activeFilters?: AuditReportFilters;
  threads?: readonly AgentThread[];
  initialTab?: ExportModalTab;
  onClose: () => void;
  onPreviewReplay?: (snapshot: ReplaySnapshot) => void;
}

const EMPTY_THREADS: readonly AgentThread[] = [];
const EMPTY_TRIAGE_ENTRIES: readonly LocalTriageEntry[] = [];

const MODAL_TABS: ReadonlyArray<{ id: ExportModalTab; label: string; Icon: typeof FileText }> = [
  { id: 'architecture', label: 'ARCHITECTURE.md', Icon: FileText },
  { id: 'modules', label: 'Module Docs', Icon: FileCode2 },
  { id: 'audit', label: 'Audit Report', Icon: ShieldCheck },
  { id: 'replay', label: 'Replay Snapshot', Icon: FileJson },
];

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function getParentDir(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '(root)' : filePath.slice(0, idx);
}

interface SelectableTurnItem {
  id: string;
  threadTitle: string;
  question: string;
  traceCount: number;
}

function extractSelectableTurns(threads: readonly AgentThread[]): SelectableTurnItem[] {
  const items: SelectableTurnItem[] = [];
  for (const thread of threads) {
    let lastQuestion = thread.title || 'Investigation turn';
    for (const turn of thread.turns) {
      if (turn.role === 'user') {
        if (turn.content.trim()) lastQuestion = turn.content.trim();
        continue;
      }
      if (turn.role === 'assistant') {
        items.push({
          id: turn.id,
          threadTitle: thread.title,
          question: lastQuestion,
          traceCount: turn.traceSteps.length,
        });
      }
    }
  }
  return items;
}

export function ExportCenterModal({
  open,
  index,
  fileContents,
  findings,
  triageEntries = EMPTY_TRIAGE_ENTRIES,
  activeFilters,
  threads = EMPTY_THREADS,
  initialTab = 'architecture',
  onClose,
  onPreviewReplay,
}: ExportCenterModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [activeTab, setActiveTab] = useState<ExportModalTab>(initialTab);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const allFilePaths = useMemo(() => Object.keys(index.files).sort(), [index.files]);
  const directories = useMemo(() => {
    const dirs = new Set<string>();
    for (const fp of allFilePaths) {
      const d = getParentDir(fp);
      if (d !== '(root)') dirs.add(d);
    }
    return Array.from(dirs).sort();
  }, [allFilePaths]);

  // Tab 2: Module docs selections
  const [selectedModulePaths, setSelectedModulePaths] = useState<string[]>(() =>
    allFilePaths.filter((p) => !index.files[p]?.isTestFile).slice(0, 8),
  );
  const [includeUsageExamples, setIncludeUsageExamples] = useState(false);

  // Tab 3: Audit report format
  const [auditFormat, setAuditFormat] = useState<AuditFormat>('markdown');

  // Tab 4: Replay snapshot redaction controls
  const [excludedPaths, setExcludedPaths] = useState<string[]>(() =>
    allFilePaths.filter((p) => index.files[p]?.isTestFile),
  );
  const selectableTurns = useMemo(() => extractSelectableTurns(threads), [threads]);
  const selectableTurnsKey = useMemo(
    () => selectableTurns.map((t) => t.id).join('\0'),
    [selectableTurns],
  );
  const [selectedTurnIds, setSelectedTurnIds] = useState<string[]>(() =>
    selectableTurns.map((t) => t.id),
  );

  // Reset tab when opened with a new initialTab
  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  // Sync selections only when repo changes
  useEffect(() => {
    setSelectedModulePaths(allFilePaths.filter((p) => !index.files[p]?.isTestFile).slice(0, 8));
    setExcludedPaths(allFilePaths.filter((p) => index.files[p]?.isTestFile));
  }, [index.repoId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setSelectedTurnIds(selectableTurnsKey ? selectableTurnsKey.split('\0') : []);
  }, [selectableTurnsKey]);

  // Manage native <dialog> lifecycle safely (with jsdom compatibility)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const effectiveFindings = findings ?? index.preScanFindings;

  const architectureResult = useMemo(
    () => (open ? generateArchitectureMarkdown(index, fileContents) : null),
    [open, index, fileContents],
  );

  const moduleMarkdown = useMemo(
    () =>
      open
        ? generateModuleReferenceMarkdown(index, selectedModulePaths, {
            includeUsageExamples,
          })
        : '',
    [open, index, selectedModulePaths, includeUsageExamples],
  );

  const auditPrepared = useMemo(
    () =>
      open
        ? prepareAuditReportData(index, effectiveFindings, {
            filters: activeFilters,
            triageEntries,
          })
        : null,
    [open, index, effectiveFindings, activeFilters, triageEntries],
  );

  const auditOutput = useMemo(() => {
    if (!open) return '';
    const opts = { filters: activeFilters, triageEntries };
    switch (auditFormat) {
      case 'html':
        return exportAuditReportHtml(index, effectiveFindings, opts);
      case 'json':
        return exportAuditReportJson(index, effectiveFindings, opts);
      case 'markdown':
      default:
        return exportAuditReportMarkdown(index, effectiveFindings, opts);
    }
  }, [open, auditFormat, index, effectiveFindings, activeFilters, triageEntries]);

  const replayResult = useMemo(
    () =>
      open
        ? buildSanitizedReplaySnapshot({
            index,
            fileContents,
            threads,
            selectedTurnIds,
            excludedPaths,
            generatedWithModel:
              threads.length > 0 ? 'Local LLM session (sanitized)' : 'Static AST analysis (no LLM)',
          })
        : null,
    [open, index, fileContents, threads, selectedTurnIds, excludedPaths],
  );

  if (!open) {
    return null;
  }

  const handleCopy = async (key: string, text: string) => {
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const toggleModulePath = (path: string) => {
    setSelectedModulePaths((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  };

  const toggleModuleDir = (dir: string) => {
    const dirFiles = allFilePaths.filter((p) => p.startsWith(`${dir}/`));
    const allSelected = dirFiles.length > 0 && dirFiles.every((p) => selectedModulePaths.includes(p));
    setSelectedModulePaths((prev) => {
      if (allSelected) {
        return prev.filter((p) => !p.startsWith(`${dir}/`));
      }
      return Array.from(new Set([...prev, ...dirFiles])).sort();
    });
  };

  const toggleExcludedPath = (path: string) => {
    setExcludedPaths((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  };

  const toggleExcludedDir = (dir: string) => {
    const dirFiles = allFilePaths.filter((p) => p.startsWith(`${dir}/`));
    const allExcluded = dirFiles.length > 0 && dirFiles.every((p) => excludedPaths.includes(p));
    setExcludedPaths((prev) => {
      if (allExcluded) {
        return prev.filter((p) => !p.startsWith(`${dir}/`));
      }
      return Array.from(new Set([...prev, ...dirFiles])).sort();
    });
  };

  const toggleTurnId = (turnId: string) => {
    setSelectedTurnIds((prev) =>
      prev.includes(turnId) ? prev.filter((id) => id !== turnId) : [...prev, turnId],
    );
  };

  const triggerDownload = (filename: string, content: string, mimeType: string) => {
    downloadTextFile(filename, content, mimeType);
    pushToast({
      title: 'Export downloaded',
      description: filename,
      tone: 'success',
    });
  };

  const handleDownloadAudit = () => {
    const ext = auditFormat === 'html' ? 'html' : auditFormat === 'json' ? 'json' : 'md';
    const mime =
      auditFormat === 'html'
        ? 'text/html;charset=utf-8'
        : auditFormat === 'json'
          ? 'application/json;charset=utf-8'
          : 'text/markdown;charset=utf-8';
    triggerDownload(`${index.name}-audit-report.${ext}`, auditOutput, mime);
  };

  const activeFilterChips: string[] = [];
  if (activeFilters?.severities?.length) {
    activeFilterChips.push(`Severities: ${activeFilters.severities.join(', ')}`);
  }
  if (activeFilters?.categories?.length) {
    activeFilterChips.push(`Categories: ${activeFilters.categories.join(', ')}`);
  }
  if (activeFilters?.languages?.length) {
    activeFilterChips.push(`Languages: ${activeFilters.languages.join(', ')}`);
  }
  if (activeFilters?.triageStatuses?.length) {
    activeFilterChips.push(`Statuses: ${activeFilters.triageStatuses.join(', ')}`);
  }
  if (activeFilters?.directoryPrefix) {
    activeFilterChips.push(`Dir: ${activeFilters.directoryPrefix}`);
  }
  if (activeFilters?.includeDismissed === false) {
    activeFilterChips.push('Dismissed hidden');
  }
  if (activeFilterChips.length === 0) {
    activeFilterChips.push('All findings included');
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      className="m-auto w-[min(96vw,1080px)] max-w-none overflow-hidden rounded-[6px] border border-border-subtle bg-bg-surface p-0 text-ink-primary backdrop:bg-black/65"
    >
      <div className="@container flex max-h-[88vh] flex-col">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b border-border-subtle bg-bg-canvas px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-sm font-semibold text-ink-primary">
              Export &amp; Sanitized Replay Center — {index.name}
            </h2>
            <p className="truncate text-[11px] text-ink-secondary">
              Read-only local generation · Zero uploads · Strict secret redaction before Mode C export
            </p>
          </div>
          <button
            type="button"
            aria-label="Close export center"
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border-subtle bg-bg-surface text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Export formats"
          className="flex flex-wrap gap-1 border-b border-border-subtle bg-bg-surface px-4 py-2"
        >
          {MODAL_TABS.map(({ id, label, Icon }) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                id={`export-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={selected ? `export-panel-${id}` : undefined}
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                  selected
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

        {/* Panel Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {/* Tab 1: ARCHITECTURE.md */}
          {activeTab === 'architecture' && architectureResult && (
            <div
              id="export-panel-architecture"
              role="tabpanel"
              aria-labelledby="export-tab-architecture"
              className="flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 font-mono text-[11px] font-medium text-status-verified tabular-nums">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {architectureResult.verifiedPaths.length}/
                    {architectureResult.verifiedPaths.length +
                      architectureResult.unverifiedPaths.length}{' '}
                    Verified Paths
                  </span>
                  {architectureResult.unverifiedPaths.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded border border-status-repaired/40 bg-status-repaired/10 px-2 py-0.5 font-mono text-[11px] text-status-repaired tabular-nums">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {architectureResult.unverifiedPaths.length} unverified
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    {formatKb(new TextEncoder().encode(architectureResult.markdown).byteLength)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy('arch', architectureResult.markdown)}
                    className="inline-flex items-center gap-1.5 rounded border border-border-subtle bg-bg-elevated px-2.5 py-1 text-xs font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    {copiedKey === 'arch' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-status-verified" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Markdown
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        'ARCHITECTURE.md',
                        architectureResult.markdown,
                        'text/markdown;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download .md
                  </button>
                </div>
              </div>
              <pre className="max-h-[52vh] overflow-auto rounded border border-border-subtle bg-bg-canvas p-3 font-mono text-[11px] leading-relaxed text-ink-primary">
                <code>{architectureResult.markdown}</code>
              </pre>
            </div>
          )}

          {/* Tab 2: Module Docs */}
          {activeTab === 'modules' && (
            <div
              id="export-panel-modules"
              role="tabpanel"
              aria-labelledby="export-tab-modules"
              className="grid grid-cols-1 gap-3 @3xl:grid-cols-[minmax(0,280px)_minmax(0,1fr)]"
            >
              <div className="flex flex-col gap-2 rounded border border-border-subtle bg-bg-canvas p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink-primary">
                    Modules ({selectedModulePaths.length})
                  </span>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedModulePaths([...allFilePaths])}
                      className="text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      All
                    </button>
                    <span aria-hidden="true" className="text-ink-secondary">
                      ·
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedModulePaths([])}
                      className="text-ink-secondary hover:text-ink-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <label className="flex items-start gap-2 rounded border border-border-subtle bg-bg-surface p-2 text-[11px] text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={includeUsageExamples}
                    onChange={(e) => setIncludeUsageExamples(e.target.checked)}
                    className="mt-0.5 accent-accent"
                  />
                  <span>Include unverified prose usage examples</span>
                </label>

                {directories.length > 0 && (
                  <div className="flex flex-wrap gap-1 border-b border-border-subtle pb-2">
                    {directories.map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => toggleModuleDir(dir)}
                        className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:border-accent hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        Toggle {dir}/
                      </button>
                    ))}
                  </div>
                )}

                <div className="max-h-[42vh] space-y-1 overflow-y-auto pr-1">
                  {allFilePaths.map((fp) => (
                    <label
                      key={fp}
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-bg-elevated"
                    >
                      <input
                        type="checkbox"
                        checked={selectedModulePaths.includes(fp)}
                        onChange={() => toggleModulePath(fp)}
                        className="accent-accent"
                      />
                      <span className="min-w-0 flex-1 truncate font-mono text-ink-primary" title={fp}>
                        {fp}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    {formatKb(new TextEncoder().encode(moduleMarkdown).byteLength)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        'MODULE_REFERENCE.md',
                        moduleMarkdown,
                        'text/markdown;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download .md
                  </button>
                </div>
                <pre className="max-h-[52vh] overflow-auto rounded border border-border-subtle bg-bg-canvas p-3 font-mono text-[11px] leading-relaxed text-ink-primary">
                  <code>{moduleMarkdown}</code>
                </pre>
              </div>
            </div>
          )}

          {/* Tab 3: Audit Report */}
          {activeTab === 'audit' && auditPrepared && (
            <div
              id="export-panel-audit"
              role="tabpanel"
              aria-labelledby="export-tab-audit"
              className="flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Audit report format">
                  {(
                    [
                      { id: 'markdown', label: 'Markdown' },
                      { id: 'html', label: 'Standalone HTML' },
                      { id: 'json', label: 'JSON' },
                    ] as const
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      aria-pressed={auditFormat === fmt.id}
                      onClick={() => setAuditFormat(fmt.id)}
                      className={`rounded border px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                        auditFormat === fmt.id
                          ? 'border-accent bg-accent/15 text-ink-primary'
                          : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    {auditPrepared.summary.total} findings ·{' '}
                    {formatKb(new TextEncoder().encode(auditOutput).byteLength)}
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadAudit}
                    className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download {auditFormat === 'html' ? '.html' : auditFormat === 'json' ? '.json' : '.md'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 rounded border border-border-subtle bg-bg-canvas px-3 py-2 text-[11px]">
                <span className="font-medium text-ink-secondary">Active filters:</span>
                {activeFilterChips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-primary"
                  >
                    {chip}
                  </span>
                ))}
                <span className="ml-auto font-mono text-[10px] text-ink-secondary tabular-nums">
                  Confirmed: {auditPrepared.summary.byLocalDecision.confirmed} · Dismissed:{' '}
                  {auditPrepared.summary.byLocalDecision.false_positive}
                </span>
              </div>

              <pre className="max-h-[48vh] overflow-auto rounded border border-border-subtle bg-bg-canvas p-3 font-mono text-[11px] leading-relaxed text-ink-primary">
                <code>{auditOutput.slice(0, 12000)}</code>
              </pre>
            </div>
          )}

          {/* Tab 4: Sanitized Replay Snapshot (Mode C) */}
          {activeTab === 'replay' && replayResult && (
            <div
              id="export-panel-replay"
              role="tabpanel"
              aria-labelledby="export-tab-replay"
              className="grid grid-cols-1 gap-3 @3xl:grid-cols-[minmax(0,300px)_minmax(0,1fr)]"
            >
              <div className="flex flex-col gap-3">
                {/* Exclude Private Files / Folders */}
                <section className="rounded border border-border-subtle bg-bg-canvas p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                      <Lock className="h-3.5 w-3.5 text-status-repaired" aria-hidden="true" />
                      Exclude Private Paths ({excludedPaths.length})
                    </h3>
                  </div>
                  {directories.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1 border-b border-border-subtle pb-2">
                      {directories.map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => toggleExcludedDir(dir)}
                          className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:border-status-repaired hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {dir}/
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                    {allFilePaths.map((fp) => (
                      <label
                        key={fp}
                        className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-[11px] hover:bg-bg-elevated"
                      >
                        <input
                          type="checkbox"
                          aria-label={`Exclude ${fp}`}
                          checked={excludedPaths.includes(fp)}
                          onChange={() => toggleExcludedPath(fp)}
                          className="accent-accent"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-ink-primary" title={fp}>
                          {fp}
                        </span>
                      </label>
                    ))}
                  </div>
                </section>

                {/* Recorded Chat Turns */}
                <section className="rounded border border-border-subtle bg-bg-canvas p-3">
                  <h3 className="mb-2 text-xs font-semibold text-ink-primary">
                    Recorded Turns ({selectedTurnIds.length}/{selectableTurns.length})
                  </h3>
                  {selectableTurns.length === 0 ? (
                    <p className="text-[11px] text-ink-secondary">
                      No assistant chat turns recorded yet. Snapshot will include diagrams, findings, and curated files.
                    </p>
                  ) : (
                    <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                      {selectableTurns.map((turn) => (
                        <label
                          key={turn.id}
                          className="flex cursor-pointer items-start gap-2 rounded border border-border-subtle bg-bg-surface p-1.5 text-[11px] hover:bg-bg-elevated"
                        >
                          <input
                            type="checkbox"
                            checked={selectedTurnIds.includes(turn.id)}
                            onChange={() => toggleTurnId(turn.id)}
                            className="mt-0.5 accent-accent"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-ink-primary">
                              {turn.question}
                            </span>
                            <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                              {turn.traceCount} tool step{turn.traceCount === 1 ? '' : 's'}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                {/* Summary Bar & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle bg-bg-canvas px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 font-mono text-status-verified tabular-nums">
                      schema v1
                    </span>
                    <span
                      data-testid="replay-export-size"
                      className="font-mono font-semibold text-ink-primary tabular-nums"
                    >
                      {formatKb(replayResult.byteSize)}
                    </span>
                    <span className="font-mono text-ink-secondary tabular-nums">
                      {Object.keys(replayResult.snapshot.sampleFiles).length} files ·{' '}
                      {replayResult.snapshot.diagrams.length} diagrams ·{' '}
                      {replayResult.snapshot.recordedTurns.length} turns
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          `${index.name}-replay-snapshot.json`,
                          replayResult.jsonString,
                          'application/json;charset=utf-8',
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded border border-border-subtle bg-bg-elevated px-2.5 py-1 text-xs font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download .json
                    </button>
                    {onPreviewReplay && (
                      <button
                        type="button"
                        onClick={() => onPreviewReplay(replayResult.snapshot)}
                        className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Preview in Mode C
                      </button>
                    )}
                  </div>
                </div>

                {/* Highlighted Masked Secrets Audit List */}
                <section
                  aria-label="Masked Secrets Audit"
                  className="rounded border border-status-repaired/45 bg-status-repaired/10 p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-status-repaired">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Masked Secrets Audit ({replayResult.maskedMatches.length})
                    </h3>
                    <span className="text-[10px] text-ink-secondary">
                      Raw values replaced before export
                    </span>
                  </div>
                  {replayResult.maskedMatches.length === 0 ? (
                    <p className="text-[11px] text-ink-secondary">
                      No secret-like strings detected in the selected export payload.
                    </p>
                  ) : (
                    <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                      {replayResult.maskedMatches.map((match, idx) => (
                        <li
                          key={`${match.filePath}:${match.line}:${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle bg-bg-surface px-2 py-1 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-ink-primary">
                              {match.filePath}:L{match.line}
                            </span>
                            <span className="ml-2 rounded border border-status-critical/40 bg-status-critical/10 px-1 py-0.5 font-mono text-[10px] text-status-critical">
                              {match.secretType}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] tabular-nums">
                            <span className="text-ink-secondary">{match.originalPreviewMasked}</span>
                            <span className="mx-1 text-ink-secondary">→</span>
                            <span className="font-semibold text-status-verified">
                              {match.replacement}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Preview JSON */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary">
                    <Eye className="h-3 w-3" aria-hidden="true" />
                    <span>Sanitized JSON Preview</span>
                  </div>
                  <pre className="max-h-48 overflow-auto rounded border border-border-subtle bg-bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-primary">
                    <code>{replayResult.jsonString.slice(0, 6000)}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
