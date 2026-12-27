import {
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  FileCode2,
  FileDiff,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Info,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  analyzeGitDiffImpact,
  analyzeSnapshotComparison,
  buildSampleGitDiffForRepo,
  type SnapshotComparisonReport,
} from '@/engine/diff';
import { computeReverseBlastRadius } from '@/engine/graph';
import {
  ingestDirectoryHandle,
  ingestZipArchive,
  type IngestedRepo,
  type ReadOnlyDirectoryHandle,
} from '@/engine/ingestion';
import type { DiffImpactReport, RepoIndex } from '@/types';

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' }) => Promise<ReadOnlyDirectoryHandle>;
}

export interface SnapshotIndexResult {
  index: RepoIndex;
  fileContents: Record<string, string>;
}

export interface ManualDiffExplorerProps {
  index: RepoIndex;
  fileContents: Record<string, string>;
  onOpenFile: (filePath: string, line?: number) => void;
  onIndexSnapshot: (payload: IngestedRepo) => Promise<SnapshotIndexResult>;
}

type InputMode = 'diff' | 'snapshot';

interface LoadedSnapshot {
  label: string;
  index: RepoIndex;
  fileContents: Record<string, string>;
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Could not read uploaded ZIP archive bytes.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
    reader.readAsArrayBuffer(file);
  });
}

function formatSigned(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function formatSignedFloat(value: number): string {
  const fixed = value.toFixed(2);
  if (value > 0) return `+${fixed}`;
  return fixed;
}

function deltaTone(value: number, lowerIsBetter = true): string {
  if (value === 0) return 'text-ink-secondary';
  const isWorse = lowerIsBetter ? value > 0 : value < 0;
  return isWorse ? 'text-status-critical' : 'text-status-verified';
}

function SeverityBadge({ severity }: { severity: 'high' | 'medium' | 'low' }) {
  if (severity === 'high') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-status-critical/50 bg-status-critical/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-status-critical">
        <AlertCircle className="h-3 w-3" aria-hidden="true" />
        HIGH
      </span>
    );
  }
  if (severity === 'medium') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-status-repaired/50 bg-status-repaired/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-status-repaired">
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        MEDIUM
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-ink-secondary">
      <Info className="h-3 w-3" aria-hidden="true" />
      LOW
    </span>
  );
}

function ChangeTypeBadge({
  changeType,
}: {
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
}) {
  const styles: Record<typeof changeType, string> = {
    added: 'border-status-verified/50 bg-status-verified/10 text-status-verified',
    modified: 'border-accent/50 bg-accent/10 text-accent',
    deleted: 'border-status-critical/50 bg-status-critical/10 text-status-critical',
    renamed: 'border-status-repaired/50 bg-status-repaired/10 text-status-repaired',
  };
  return (
    <span
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${styles[changeType]}`}
    >
      {changeType}
    </span>
  );
}

interface SnapshotDropzoneProps {
  side: 'before' | 'after';
  title: string;
  snapshot: LoadedSnapshot | null;
  isLoading: boolean;
  error: string | null;
  supportsDirectoryPicker: boolean;
  canUseActiveRepo: boolean;
  onZipFile: (file: File) => void;
  onPickFolder: () => void;
  onUseActiveRepo: () => void;
  onClear: () => void;
}

function SnapshotDropzone({
  side,
  title,
  snapshot,
  isLoading,
  error,
  supportsDirectoryPicker,
  canUseActiveRepo,
  onZipFile,
  onPickFolder,
  onUseActiveRepo,
  onClear,
}: SnapshotDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const [dragActive, setDragActive] = useState(false);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file) onZipFile(file);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onZipFile(file);
    event.target.value = '';
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className={`flex min-w-0 flex-col gap-2 rounded border border-dashed p-3 transition-colors ${
        dragActive
          ? 'border-accent bg-accent/10'
          : snapshot
            ? 'border-status-verified/50 bg-bg-canvas'
            : 'border-border-subtle bg-bg-canvas'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
          {title}
        </span>
        {snapshot && (
          <button
            type="button"
            onClick={onClear}
            aria-label={`Clear ${side} snapshot`}
            className="inline-flex h-5 items-center gap-1 rounded border border-border-subtle px-1.5 text-[10px] text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
            Clear
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-ink-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          Indexing {side} snapshot locally…
        </div>
      ) : snapshot ? (
        <div className="space-y-1 py-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-ink-primary">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-status-verified" aria-hidden="true" />
            <span className="truncate font-mono">{snapshot.label}</span>
          </div>
          <div className="font-mono text-[11px] text-ink-secondary tabular-nums">
            {snapshot.index.totalFiles} files · {snapshot.index.totalLines} LOC ·{' '}
            {snapshot.index.circularCycles.length} cycles
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-ink-secondary">
          Drop a local <span className="font-mono">.zip</span> archive or pick a read-only folder.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept=".zip,application/zip"
          aria-label={`Upload ${side} snapshot ZIP`}
          onChange={handleInputChange}
          className="sr-only"
        />
        <button
          type="button"
          disabled={isLoading}
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 text-[11px] font-medium text-ink-primary hover:bg-bg-elevated disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Upload className="h-3 w-3" aria-hidden="true" />
          Choose .zip
        </button>

        <button
          type="button"
          disabled={isLoading || !supportsDirectoryPicker}
          onClick={onPickFolder}
          title={
            supportsDirectoryPicker
              ? 'Open a local folder in strict read-only mode'
              : 'Read-only folder picker requires a Chromium browser; use .zip instead.'
          }
          className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 text-[11px] font-medium text-ink-primary hover:bg-bg-elevated disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <FolderOpen className="h-3 w-3" aria-hidden="true" />
          Select Folder
        </button>

        {canUseActiveRepo && !snapshot && (
          <button
            type="button"
            disabled={isLoading}
            onClick={onUseActiveRepo}
            className="inline-flex h-7 items-center gap-1 rounded border border-accent/50 bg-accent/10 px-2 text-[11px] font-medium text-accent hover:bg-accent/20 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-accent"
          >
            Use Active Repo
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-[11px] text-status-critical">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Dual-Input Local Manual Diff Impact Explorer (US-3.34, US-3.35, US-3.36).
 * Analyzes pasted local `git diff` patches or side-by-side `Before` vs `After`
 * ZIP/read-only folder snapshots completely offline.
 */
export function ManualDiffExplorer({
  index,
  fileContents,
  onOpenFile,
  onIndexSnapshot,
}: ManualDiffExplorerProps) {
  const tabIdPrefix = useId();
  const textareaId = useId();

  const [mode, setMode] = useState<InputMode>('diff');
  const [rawDiff, setRawDiff] = useState('');
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffReport, setDiffReport] = useState<DiffImpactReport | null>(null);

  const [beforeSnap, setBeforeSnap] = useState<LoadedSnapshot | null>(null);
  const [afterSnap, setAfterSnap] = useState<LoadedSnapshot | null>(null);
  const [loadingSides, setLoadingSides] = useState<{ before: boolean; after: boolean }>({
    before: false,
    after: false,
  });
  const [beforeError, setBeforeError] = useState<string | null>(null);
  const [afterError, setAfterError] = useState<string | null>(null);
  const requestSeqRef = useRef<{ before: number; after: number }>({ before: 0, after: 0 });

  const [checkedItems, setCheckedItems] = useState<Set<string>>(() => new Set());

  const snapshotComparison = useMemo<SnapshotComparisonReport | null>(() => {
    if (!beforeSnap || !afterSnap) {
      return null;
    }
    return analyzeSnapshotComparison(
      beforeSnap.index,
      afterSnap.index,
      beforeSnap.fileContents,
      afterSnap.fileContents,
    );
  }, [beforeSnap, afterSnap]);

  const supportsDirectoryPicker = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function',
    [],
  );

  const activeReport: DiffImpactReport | null =
    mode === 'diff' ? diffReport : snapshotComparison?.report ?? null;

  const activeIndexForMeta =
    mode === 'snapshot' && afterSnap ? afterSnap.index : index;
  const fallbackIndexForMeta =
    mode === 'snapshot' && beforeSnap ? beforeSnap.index : undefined;

  const summaryCounts = useMemo(() => {
    if (!activeReport) return null;
    let modifiedSymbolsCount = 0;
    let signatureBreaksCount = 0;
    for (const file of activeReport.changedFiles) {
      modifiedSymbolsCount += file.modifiedSymbols.length;
      signatureBreaksCount += file.modifiedSymbols.filter((s) => s.signatureChanged).length;
    }
    return {
      changedFiles: activeReport.changedFiles.length,
      modifiedSymbols: modifiedSymbolsCount,
      signatureBreaks: signatureBreaksCount,
      impactedCallers: activeReport.impactedDependents.length,
      newCycles: activeReport.newCircularCycles.length,
    };
  }, [activeReport]);

  const groupedDependents = useMemo(() => {
    if (!activeReport) return [];
    const hop1 = activeReport.impactedDependents.filter((d) => d.hop === 1);
    const hop2 = activeReport.impactedDependents.filter((d) => d.hop === 2);
    const hop3Plus = activeReport.impactedDependents.filter((d) => d.hop >= 3);
    const groups: Array<{
      label: string;
      entries: DiffImpactReport['impactedDependents'];
    }> = [];
    if (hop1.length > 0) groups.push({ label: 'Hop 1 — Direct Callers', entries: hop1 });
    if (hop2.length > 0) groups.push({ label: 'Hop 2 — Transitive Callers', entries: hop2 });
    if (hop3Plus.length > 0) groups.push({ label: 'Hop 3+ — Downstream Impact', entries: hop3Plus });
    return groups;
  }, [activeReport]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next: InputMode = mode === 'diff' ? 'snapshot' : 'diff';
      setMode(next);
      document.getElementById(`${tabIdPrefix}-${next}`)?.focus();
    }
  };

  const handleAnalyzeDiff = (source?: string) => {
    const patch = source ?? rawDiff;
    if (!patch.trim()) {
      setDiffError('Paste a local git diff patch or load a sample diff first.');
      setDiffReport(null);
      return;
    }
    setDiffError(null);
    const report = analyzeGitDiffImpact(patch, index, fileContents);
    if (report.changedFiles.length === 0) {
      setDiffError(
        'No file diff entries detected. Ensure the patch uses standard unified git diff format.',
      );
      setDiffReport(null);
      return;
    }
    setDiffReport(report);
    setCheckedItems(new Set());
  };

  const handleLoadSample = () => {
    const sample = buildSampleGitDiffForRepo(index, fileContents);
    if (!sample) {
      setDiffError('No exported function found in the active repository to build a sample diff.');
      return;
    }
    setDiffError(null);
    setRawDiff(sample);
  };

  const handleClearDiff = () => {
    setRawDiff('');
    setDiffError(null);
    setDiffReport(null);
    setCheckedItems(new Set());
  };

  const applySnapshotForSide = (side: 'before' | 'after', snap: LoadedSnapshot | null) => {
    if (side === 'before') {
      setBeforeSnap(snap);
      setBeforeError(null);
    } else {
      setAfterSnap(snap);
      setAfterError(null);
    }
    setCheckedItems(new Set());
  };

  const setSnapshotForSide = (side: 'before' | 'after', snap: LoadedSnapshot | null) => {
    requestSeqRef.current[side] += 1;
    setLoadingSides((prev) => (prev[side] ? { ...prev, [side]: false } : prev));
    applySnapshotForSide(side, snap);
  };

  const handleIngestZip = async (side: 'before' | 'after', file: File) => {
    const seq = ++requestSeqRef.current[side];
    setLoadingSides((prev) => ({ ...prev, [side]: true }));
    if (side === 'before') setBeforeError(null);
    else setAfterError(null);
    try {
      const bytes = await readFileBytes(file);
      const ingested = await ingestZipArchive(bytes, file.name);
      const result = await onIndexSnapshot(ingested);
      if (requestSeqRef.current[side] !== seq) return;
      applySnapshotForSide(side, {
        label: file.name,
        index: result.index,
        fileContents: result.fileContents,
      });
    } catch (err) {
      if (requestSeqRef.current[side] !== seq) return;
      const msg = err instanceof Error ? err.message : 'Failed to index ZIP snapshot.';
      if (side === 'before') setBeforeError(msg);
      else setAfterError(msg);
    } finally {
      if (requestSeqRef.current[side] === seq) {
        setLoadingSides((prev) => ({ ...prev, [side]: false }));
      }
    }
  };

  const handlePickFolder = async (side: 'before' | 'after') => {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) return;
    const seq = ++requestSeqRef.current[side];
    setLoadingSides((prev) => ({ ...prev, [side]: true }));
    if (side === 'before') setBeforeError(null);
    else setAfterError(null);
    try {
      const handle = await picker({ mode: 'read' });
      const ingested = await ingestDirectoryHandle(handle);
      const result = await onIndexSnapshot(ingested);
      if (requestSeqRef.current[side] !== seq) return;
      applySnapshotForSide(side, {
        label: handle.name || 'folder',
        index: result.index,
        fileContents: result.fileContents,
      });
    } catch (err) {
      if (requestSeqRef.current[side] !== seq) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to index folder snapshot.';
      if (side === 'before') setBeforeError(msg);
      else setAfterError(msg);
    } finally {
      if (requestSeqRef.current[side] === seq) {
        setLoadingSides((prev) => ({ ...prev, [side]: false }));
      }
    }
  };

  const toggleChecklistItem = (item: string) => {
    setCheckedItems((prev) => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });
  };

  const reviewedCount = useMemo(() => {
    if (!activeReport) return 0;
    return activeReport.manualReviewChecklist.filter((item) => checkedItems.has(item)).length;
  }, [activeReport, checkedItems]);

  const getDirectCallerPaths = (filePath: string): string[] => {
    const edges =
      mode === 'snapshot' && beforeSnap && afterSnap
        ? [...beforeSnap.index.edges, ...afterSnap.index.edges]
        : index.edges;
    const direct = computeReverseBlastRadius(filePath, edges, 1).direct;
    return direct.slice(0, 3);
  };

  return (
    <section
      aria-label="Manual diff impact explorer"
      className="flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex items-center gap-2">
          <FileDiff className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-ink-primary">Manual Diff Impact</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded border border-status-verified/40 bg-status-verified/10 px-2 py-0.5 font-mono text-[10px] font-medium text-status-verified">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          100% Local · Offline Diff Analysis
        </span>
      </header>

      {/* Dual-input mode toggle */}
      <div
        role="tablist"
        aria-label="Diff input mode"
        onKeyDown={handleTabKeyDown}
        className="flex border-b border-border-subtle bg-bg-canvas px-2 pt-1.5"
      >
        <button
          id={`${tabIdPrefix}-diff`}
          type="button"
          role="tab"
          aria-selected={mode === 'diff'}
          onClick={() => setMode('diff')}
          className={`inline-flex items-center gap-1.5 rounded-t border border-b-0 px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            mode === 'diff'
              ? 'border-border-subtle bg-bg-surface text-ink-primary'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
          Paste git diff
        </button>
        <button
          id={`${tabIdPrefix}-snapshot`}
          type="button"
          role="tab"
          aria-selected={mode === 'snapshot'}
          onClick={() => setMode('snapshot')}
          className={`inline-flex items-center gap-1.5 rounded-t border border-b-0 px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            mode === 'snapshot'
              ? 'border-border-subtle bg-bg-surface text-ink-primary'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
          Compare Snapshots
        </button>
      </div>

      {/* Scrollable workspace */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {mode === 'diff' ? (
          <div className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-2.5">
            <label
              htmlFor={textareaId}
              className="block text-[11px] font-medium text-ink-secondary"
            >
              Paste local <span className="font-mono text-ink-primary">git diff</span> patch (read-only analysis, zero hooks)
            </label>
            <textarea
              id={textareaId}
              aria-label="Local git diff patch"
              value={rawDiff}
              onChange={(event) => {
                setRawDiff(event.target.value);
                if (diffError) setDiffError(null);
              }}
              placeholder={'diff --git a/src/auth/jwt.ts b/src/auth/jwt.ts\n--- a/src/auth/jwt.ts\n+++ b/src/auth/jwt.ts\n@@ -127,3 +127,3 @@'}
              rows={7}
              spellCheck={false}
              className="w-full resize-y rounded border border-border-subtle bg-bg-surface p-2 font-mono text-[11px] leading-relaxed text-ink-primary placeholder:text-ink-secondary/60 focus-visible:outline-2 focus-visible:outline-accent"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleAnalyzeDiff()}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-accent/60 bg-accent/15 px-2.5 text-xs font-medium text-accent hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Play className="h-3 w-3" aria-hidden="true" />
                Analyze Diff
              </button>
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-border-subtle bg-bg-surface px-2.5 text-xs font-medium text-ink-primary hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Sparkles className="h-3 w-3 text-status-repaired" aria-hidden="true" />
                Load Sample Diff
              </button>
              <button
                type="button"
                onClick={handleClearDiff}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-border-subtle bg-bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                Clear
              </button>
            </div>
            {diffError && (
              <p role="alert" className="text-[11px] text-status-critical">
                {diffError}
              </p>
            )}
          </div>
        ) : (
          <div className="@container">
            <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
              <SnapshotDropzone
                side="before"
                title="Before Snapshot"
                snapshot={beforeSnap}
                isLoading={loadingSides.before}
                error={beforeError}
                supportsDirectoryPicker={supportsDirectoryPicker}
                canUseActiveRepo={index.totalFiles > 0}
                onZipFile={(file) => void handleIngestZip('before', file)}
                onPickFolder={() => void handlePickFolder('before')}
                onUseActiveRepo={() =>
                  setSnapshotForSide('before', {
                    label: `${index.name} (active)`,
                    index,
                    fileContents,
                  })
                }
                onClear={() => setSnapshotForSide('before', null)}
              />
              <SnapshotDropzone
                side="after"
                title="After Snapshot"
                snapshot={afterSnap}
                isLoading={loadingSides.after}
                error={afterError}
                supportsDirectoryPicker={supportsDirectoryPicker}
                canUseActiveRepo={false}
                onZipFile={(file) => void handleIngestZip('after', file)}
                onPickFolder={() => void handlePickFolder('after')}
                onUseActiveRepo={() => undefined}
                onClear={() => setSnapshotForSide('after', null)}
              />
            </div>
            {beforeSnap && afterSnap && (
              <div className="mt-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setCheckedItems(new Set())}
                  className="inline-flex h-7 items-center gap-1.5 rounded border border-accent/60 bg-accent/15 px-2.5 text-xs font-medium text-accent hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
                  Compare Snapshots
                </button>
              </div>
            )}
          </div>
        )}

        {/* Impact Report View */}
        {activeReport && summaryCounts && (
          <div className="space-y-3">
            {/* Metric strip */}
            <div className="@container">
              <div className="grid grid-cols-2 gap-2 @md:grid-cols-5">
                <div className="rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    Changed Files
                  </div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-ink-primary tabular-nums">
                    {summaryCounts.changedFiles}
                  </div>
                </div>
                <div className="rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    Modified Symbols
                  </div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-ink-primary tabular-nums">
                    {summaryCounts.modifiedSymbols}
                  </div>
                </div>
                <div className="rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    Signature Breaks
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                      summaryCounts.signatureBreaks > 0
                        ? 'text-status-critical'
                        : 'text-ink-primary'
                    }`}
                  >
                    {summaryCounts.signatureBreaks}
                  </div>
                </div>
                <div className="rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    Impacted Callers
                  </div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-status-repaired tabular-nums">
                    {summaryCounts.impactedCallers}
                  </div>
                </div>
                <div className="rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                    New Cycles
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                      summaryCounts.newCycles > 0 ? 'text-status-cycle' : 'text-status-verified'
                    }`}
                  >
                    {summaryCounts.newCycles}
                  </div>
                </div>
              </div>
              {mode === 'snapshot' && snapshotComparison && (
                <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink-secondary tabular-nums">
                  <span className="text-status-verified">
                    +{snapshotComparison.summary.filesAdded} added
                  </span>
                  <span className="text-accent">
                    ~{snapshotComparison.summary.filesModified} modified
                  </span>
                  <span className="text-status-critical">
                    -{snapshotComparison.summary.filesDeleted} deleted
                  </span>
                  <span>
                    Net LOC:{' '}
                    <span className={deltaTone(snapshotComparison.summary.netLocDelta, true)}>
                      {formatSigned(snapshotComparison.summary.netLocDelta)}
                    </span>
                  </span>
                  <span>
                    Net Cycles:{' '}
                    <span className={deltaTone(snapshotComparison.summary.netCycleDelta, true)}>
                      {formatSigned(snapshotComparison.summary.netCycleDelta)}
                    </span>
                  </span>
                </div>
              )}
            </div>

            {/* New Circular Cycles alert */}
            {activeReport.newCircularCycles.length > 0 && (
              <section
                aria-label="New circular cycles"
                className="space-y-2 rounded border border-status-cycle/50 bg-status-cycle/10 p-3"
              >
                <div className="flex items-center gap-1.5">
                  <GitBranch className="h-4 w-4 text-status-cycle" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-status-cycle">
                    New Circular Dependencies Detected ({activeReport.newCircularCycles.length})
                  </h3>
                </div>
                <ul className="space-y-1.5">
                  {activeReport.newCircularCycles.map((cycle) => (
                    <li
                      key={cycle.id}
                      className="rounded border border-status-cycle/30 bg-bg-surface px-2.5 py-2"
                    >
                      <div className="mb-1 flex items-center gap-2">
                        <span className="rounded border border-status-cycle/50 bg-status-cycle/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-status-cycle">
                          {cycle.runtimeCycle ? 'Runtime Cycle' : 'Type-Only Cycle'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-ink-primary">
                        {cycle.paths.map((p, idx) => (
                          <span key={`${cycle.id}-${idx}`} className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenFile(p)}
                              className="rounded bg-bg-elevated px-1.5 py-0.5 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              {p}
                            </button>
                            {idx < cycle.paths.length - 1 && (
                              <span className="text-ink-secondary" aria-hidden="true">
                                →
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Risk Hotspots */}
            <section
              aria-label="Risk hotspots"
              className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-ink-primary">Risk Hotspots</h3>
                <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                  {activeReport.riskHotspots.length} ranked
                </span>
              </div>
              <ul className="space-y-2">
                {activeReport.riskHotspots.map((hotspot) => {
                  const directCallers = getDirectCallerPaths(hotspot.filePath);
                  return (
                    <li
                      key={hotspot.filePath}
                      className="space-y-1.5 rounded border border-border-subtle bg-bg-surface p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <SeverityBadge severity={hotspot.severity} />
                          <span className="truncate font-mono text-xs font-medium text-ink-primary">
                            {hotspot.filePath}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenFile(hotspot.filePath)}
                          aria-label={`Open file ${hotspot.filePath}`}
                          className="inline-flex h-6 items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 text-[11px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          Open File
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="font-mono text-[11px] text-ink-secondary tabular-nums">
                        {hotspot.reason}
                      </p>
                      {directCallers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-medium uppercase tracking-wide text-ink-secondary">
                            Callers:
                          </span>
                          {directCallers.map((caller) => (
                            <button
                              key={caller}
                              type="button"
                              onClick={() => onOpenFile(caller)}
                              aria-label={`Jump to caller ${caller}`}
                              className="inline-flex h-5 items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-1.5 font-mono text-[10px] text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              Jump to caller: {caller}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Changed Files & Modified AST Symbols */}
            <section
              aria-label="Changed files and modified symbols"
              className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink-primary">
                  Changed Files &amp; Modified AST Symbols
                </h3>
                <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                  {activeReport.changedFiles.length}
                </span>
              </div>
              <ul className="space-y-2">
                {activeReport.changedFiles.map((file) => (
                  <li
                    key={file.path}
                    className="space-y-1.5 rounded border border-border-subtle bg-bg-surface p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <ChangeTypeBadge changeType={file.changeType} />
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => onOpenFile(file.path)}
                          className="truncate font-mono text-xs font-medium text-ink-primary hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          {file.path}
                        </button>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums">
                        <span className="text-status-verified">+{file.linesAdded}</span>
                        {' / '}
                        <span className="text-status-critical">-{file.linesRemoved}</span>
                      </span>
                    </div>

                    {file.modifiedSymbols.length === 0 ? (
                      <p className="text-[11px] text-ink-secondary">
                        No enclosing indexed symbols modified.
                      </p>
                    ) : (
                      <ul className="space-y-1 border-t border-border-subtle/70 pt-1.5">
                        {file.modifiedSymbols.map((sym) => {
                          const symLine =
                            activeIndexForMeta.symbols[sym.symbolId]?.startLine ??
                            fallbackIndexForMeta?.symbols[sym.symbolId]?.startLine;
                          return (
                            <li
                              key={sym.symbolId}
                              className="flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenFile(file.path, symLine)}
                                className="font-mono text-[11px] font-medium text-ink-primary hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                              >
                                {sym.name}
                              </button>
                              <div className="flex flex-wrap items-center gap-1">
                                {sym.exported && (
                                  <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-px font-mono text-[9px] font-semibold uppercase text-accent">
                                    EXPORTED
                                  </span>
                                )}
                                {sym.signatureChanged && (
                                  <span className="rounded border border-status-critical/50 bg-status-critical/10 px-1.5 py-px font-mono text-[9px] font-semibold uppercase text-status-critical">
                                    SIGNATURE CHANGED
                                  </span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {/* Impacted Dependents (Reverse BFS) */}
            <section
              aria-label="Impacted dependents"
              className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink-primary">
                  Impacted Dependents (Reverse BFS)
                </h3>
                <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                  {activeReport.impactedDependents.length} callers
                </span>
              </div>
              {groupedDependents.length === 0 ? (
                <p className="text-[11px] text-ink-secondary">
                  No downstream files import the changed paths.
                </p>
              ) : (
                <div className="space-y-2">
                  {groupedDependents.map((group) => (
                    <div key={group.label} className="space-y-1">
                      <h4 className="font-mono text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                        {group.label}
                      </h4>
                      <ul className="space-y-1">
                        {group.entries.map((dep) => (
                          <li
                            key={dep.path}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle bg-bg-surface px-2.5 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-xs font-medium text-ink-primary">
                                {dep.path}
                              </div>
                              <div className="text-[11px] text-ink-secondary">{dep.reason}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenFile(dep.path)}
                              aria-label={`Jump to caller ${dep.path}`}
                              className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-border-subtle bg-bg-canvas px-2 text-[11px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              Jump to Caller
                              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Architectural Coupling Delta (Snapshot mode) */}
            {mode === 'snapshot' && snapshotComparison && (
              <section
                aria-label="Architectural coupling delta"
                className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-primary">
                    Architectural Coupling Delta
                  </h3>
                  <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                    {snapshotComparison.fanInOutShifts.length} shifted file(s)
                  </span>
                </div>

                {snapshotComparison.fanInOutShifts.length === 0 ? (
                  <p className="text-[11px] text-ink-secondary">
                    No fan-in, fan-out, LOC, or complexity shifts detected between snapshots.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded border border-border-subtle bg-bg-surface">
                    <table className="w-full min-w-[34rem] border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-border-subtle bg-bg-elevated/60 font-mono text-[10px] uppercase text-ink-secondary">
                          <th className="px-2 py-1.5 font-medium">File</th>
                          <th className="px-2 py-1.5 font-medium">Status</th>
                          <th className="px-2 py-1.5 text-right font-medium">fanIn</th>
                          <th className="px-2 py-1.5 text-right font-medium">fanOut</th>
                          <th className="px-2 py-1.5 text-right font-medium">Hub</th>
                          <th className="px-2 py-1.5 text-right font-medium">LOC</th>
                          <th className="px-2 py-1.5 text-right font-medium">CC</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle/70 font-mono tabular-nums">
                        {snapshotComparison.fanInOutShifts.map((row) => (
                          <tr key={row.filePath} className="hover:bg-bg-elevated/40">
                            <td className="px-2 py-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenFile(row.filePath)}
                                className="max-w-[16rem] truncate text-left text-ink-primary hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                              >
                                {row.filePath}
                              </button>
                            </td>
                            <td className="px-2 py-1.5">
                              <ChangeTypeBadge changeType={row.changeType} />
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                              {row.beforeFanIn}→{row.afterFanIn}{' '}
                              <span className={deltaTone(row.fanInDelta, true)}>
                                ({formatSigned(row.fanInDelta)})
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                              {row.beforeFanOut}→{row.afterFanOut}{' '}
                              <span className={deltaTone(row.fanOutDelta, true)}>
                                ({formatSigned(row.fanOutDelta)})
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                              {row.beforeHubScore.toFixed(2)}→{row.afterHubScore.toFixed(2)}{' '}
                              <span className={deltaTone(row.hubScoreDelta, true)}>
                                ({formatSignedFloat(row.hubScoreDelta)})
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                              {row.beforeLoc}→{row.afterLoc}{' '}
                              <span className={deltaTone(row.locDelta, true)}>
                                ({formatSigned(row.locDelta)})
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                              {row.beforeMaxCC}→{row.afterMaxCC}{' '}
                              <span className={deltaTone(row.ccDelta, true)}>
                                ({formatSigned(row.ccDelta)})
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {(snapshotComparison.addedSymbols.length > 0 ||
                  snapshotComparison.removedSymbols.length > 0) && (
                  <div className="flex flex-wrap gap-3 pt-1 font-mono text-[10px]">
                    {snapshotComparison.addedSymbols.length > 0 && (
                      <span className="text-status-verified">
                        +{snapshotComparison.addedSymbols.length} added symbol(s):{' '}
                        {snapshotComparison.addedSymbols
                          .slice(0, 5)
                          .map((s) => s.name)
                          .join(', ')}
                      </span>
                    )}
                    {snapshotComparison.removedSymbols.length > 0 && (
                      <span className="text-status-critical">
                        -{snapshotComparison.removedSymbols.length} removed symbol(s):{' '}
                        {snapshotComparison.removedSymbols
                          .slice(0, 5)
                          .map((s) => s.name)
                          .join(', ')}
                      </span>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Manual Review Checklist */}
            <section
              aria-label="Manual review checklist"
              className="space-y-2 rounded border border-border-subtle bg-bg-canvas p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <ClipboardCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-ink-primary">
                    Manual Review Checklist
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-medium text-ink-secondary tabular-nums">
                    {reviewedCount} / {activeReport.manualReviewChecklist.length} reviewed
                  </span>
                  {reviewedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setCheckedItems(new Set())}
                      className="inline-flex h-5 items-center gap-1 rounded border border-border-subtle bg-bg-surface px-1.5 text-[10px] text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <ul className="space-y-1.5">
                {activeReport.manualReviewChecklist.map((item) => {
                  const checked = checkedItems.has(item);
                  return (
                    <li key={item}>
                      <label className="flex cursor-pointer items-start gap-2 rounded border border-border-subtle bg-bg-surface px-2.5 py-2 text-xs hover:bg-bg-elevated">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleChecklistItem(item)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
                        />
                        <span
                          className={
                            checked
                              ? 'text-ink-secondary line-through'
                              : 'text-ink-primary'
                          }
                        >
                          {item}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}
      </div>
    </section>
  );
}
