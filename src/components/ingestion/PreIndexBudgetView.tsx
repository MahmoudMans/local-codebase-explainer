import { ArrowLeft, FolderCheck, FolderX, Layers, RefreshCw } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  DEFAULT_MAX_FILE_SIZE_KB,
  detectMonorepoPackages,
  estimateIndexBudget,
  filterRepoFiles,
  type IngestionFilterOptions,
} from '@/engine/ingestion';
import type { PreIndexBudgetViewProps } from './types';

const STAGE_LABELS: Record<string, string> = {
  filtering: 'Filtering files',
  wasm_load: 'Loading WASM grammars',
  parsing: 'Parsing ASTs',
  graph: 'Building dependency graph',
  prescan: 'Running deterministic pre-scan',
  search_index: 'Indexing search tokens',
  done: 'Complete',
};

function formatDurationEstimate(ms: number): string {
  if (ms < 1000) {
    return `~${ms} ms`;
  }
  return `~${(ms / 1000).toFixed(1)} s`;
}

function formatKb(bytes: number): string {
  return `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`;
}

export function PreIndexBudgetView({
  repoName,
  rawFiles,
  filterOptions,
  onFilterOptionsChange,
  gitignoreContents,
  onIndexRepo,
  onBack,
  isResync = false,
  isIndexing = false,
  progress = null,
  error = null,
}: PreIndexBudgetViewProps) {
  const skipTestsId = useId();
  const skipGeneratedId = useId();
  const maxSizeId = useId();

  const mergedOptions = useMemo<IngestionFilterOptions>(
    () => ({
      ...filterOptions,
      ...(gitignoreContents !== undefined ? { gitignoreContents } : {}),
    }),
    [filterOptions, gitignoreContents],
  );

  const detectedPackages = useMemo(() => detectMonorepoPackages(rawFiles), [rawFiles]);

  const { filtered, budget } = useMemo(
    () => ({
      filtered: filterRepoFiles(rawFiles, mergedOptions),
      budget: estimateIndexBudget(rawFiles, mergedOptions),
    }),
    [rawFiles, mergedOptions],
  );

  const maxFileSizeKb = filterOptions.maxFileSizeKb ?? DEFAULT_MAX_FILE_SIZE_KB;
  const [sizeInputDraft, setSizeInputDraft] = useState(String(maxFileSizeKb));

  useEffect(() => {
    setSizeInputDraft(String(maxFileSizeKb));
  }, [maxFileSizeKb]);

  const isPackageChecked = (rootPath: string): boolean => {
    const excluded = filterOptions.excludedPaths ?? [];
    if (excluded.includes(rootPath)) {
      return false;
    }
    const selected = filterOptions.selectedPackages;
    if (!selected || selected.length === 0) {
      return true;
    }
    return selected.includes(rootPath);
  };

  const handleTogglePackage = (rootPath: string) => {
    const currentlyChecked = isPackageChecked(rootPath);
    const allRoots = detectedPackages.map((pkg) => pkg.rootPath);
    const currentCheckedRoots = allRoots.filter((root) => isPackageChecked(root));
    const nextCheckedRoots = currentlyChecked
      ? currentCheckedRoots.filter((root) => root !== rootPath)
      : [...currentCheckedRoots, rootPath];

    const prevExcludedWithoutPackages = (filterOptions.excludedPaths ?? []).filter(
      (entry) => !allRoots.includes(entry),
    );

    if (nextCheckedRoots.length === 0) {
      // Explicitly exclude all detected package roots so filterRepoFiles does not
      // treat an empty selectedPackages array as "include all".
      onFilterOptionsChange({
        ...filterOptions,
        selectedPackages: [],
        excludedPaths: [...prevExcludedWithoutPackages, ...allRoots],
      });
      return;
    }

    if (nextCheckedRoots.length === allRoots.length) {
      onFilterOptionsChange({
        ...filterOptions,
        selectedPackages: undefined,
        excludedPaths: prevExcludedWithoutPackages,
      });
      return;
    }

    onFilterOptionsChange({
      ...filterOptions,
      selectedPackages: nextCheckedRoots,
      excludedPaths: prevExcludedWithoutPackages,
    });
  };

  const languageEntries = Object.entries(budget.languageCounts).sort((a, b) => b[1] - a[1]);
  const progressMax = progress ? Math.max(1, progress.total) : 1;

  return (
    <div className="flex flex-col gap-3 text-xs text-ink-primary">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
        <div className="flex items-center gap-2">
          {onBack && !isIndexing && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-7 items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 text-[11px] text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back
            </button>
          )}
          <span className="font-mono text-sm font-semibold text-ink-primary">{repoName}</span>
          {isResync && (
            <span className="inline-flex items-center gap-1 rounded border border-status-repaired/40 bg-status-repaired/10 px-2 py-0.5 text-[11px] font-medium text-status-repaired">
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Re-Sync Folder (SHA-256)
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
          Total scanned: {budget.totalFiles} files
        </span>
      </div>

      {/* Live Metric Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded border border-border-subtle bg-bg-elevated px-2.5 py-2">
          <div className="text-[10px] font-medium tracking-wide text-ink-secondary uppercase">
            Included Files
          </div>
          <div
            data-testid="metric-included-files"
            className="mt-0.5 font-mono text-base font-semibold text-status-verified tabular-nums"
          >
            {budget.includedFiles}
          </div>
        </div>
        <div className="rounded border border-border-subtle bg-bg-elevated px-2.5 py-2">
          <div className="text-[10px] font-medium tracking-wide text-ink-secondary uppercase">
            Skipped Files
          </div>
          <div
            data-testid="metric-skipped-files"
            className="mt-0.5 font-mono text-base font-semibold text-status-unverified tabular-nums"
          >
            {budget.skippedFiles}
          </div>
        </div>
        <div className="rounded border border-border-subtle bg-bg-elevated px-2.5 py-2">
          <div className="text-[10px] font-medium tracking-wide text-ink-secondary uppercase">
            Est. LOC
          </div>
          <div
            data-testid="metric-est-loc"
            className="mt-0.5 font-mono text-base font-semibold text-ink-primary tabular-nums"
          >
            {budget.estimatedLoc.toLocaleString()}
          </div>
        </div>
        <div className="rounded border border-border-subtle bg-bg-elevated px-2.5 py-2">
          <div className="text-[10px] font-medium tracking-wide text-ink-secondary uppercase">
            Est. Parse Time
          </div>
          <div
            data-testid="metric-parse-time"
            className="mt-0.5 font-mono text-base font-semibold text-ink-primary tabular-nums"
          >
            {formatDurationEstimate(budget.estimatedParseTimeMs)}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded border border-border-subtle bg-bg-canvas p-3">
        <div className="mb-2 text-[11px] font-semibold tracking-wide text-ink-secondary uppercase">
          Pre-Index Filters
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label htmlFor={skipTestsId} className="inline-flex cursor-pointer items-center gap-2">
            <input
              id={skipTestsId}
              type="checkbox"
              checked={Boolean(filterOptions.skipTests)}
              disabled={isIndexing}
              onChange={(e) =>
                onFilterOptionsChange({ ...filterOptions, skipTests: e.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-border-subtle accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            <span>Skip Tests</span>
          </label>

          <label htmlFor={skipGeneratedId} className="inline-flex cursor-pointer items-center gap-2">
            <input
              id={skipGeneratedId}
              type="checkbox"
              checked={Boolean(filterOptions.skipGenerated)}
              disabled={isIndexing}
              onChange={(e) =>
                onFilterOptionsChange({ ...filterOptions, skipGenerated: e.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-border-subtle accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            <span>Skip Generated / Migrations</span>
          </label>

          <div className="inline-flex items-center gap-2">
            <label htmlFor={maxSizeId} className="whitespace-nowrap">
              Max File Size (KB)
            </label>
            <input
              type="range"
              min={1}
              max={2048}
              step={1}
              aria-label="Max File Size (KB) slider"
              value={Math.min(2048, Math.max(1, maxFileSizeKb))}
              disabled={isIndexing}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  setSizeInputDraft(String(parsed));
                  onFilterOptionsChange({ ...filterOptions, maxFileSizeKb: parsed });
                }
              }}
              className="w-20 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            <input
              id={maxSizeId}
              type="number"
              min={1}
              max={4096}
              step={1}
              value={sizeInputDraft}
              disabled={isIndexing}
              onChange={(e) => {
                const raw = e.target.value;
                setSizeInputDraft(raw);
                if (raw.trim() === '') {
                  return;
                }
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onFilterOptionsChange({
                    ...filterOptions,
                    maxFileSizeKb: parsed,
                  });
                }
              }}
              onBlur={() => {
                const parsed = Number.parseInt(sizeInputDraft, 10);
                const clamped = Number.isFinite(parsed) && parsed > 0 ? Math.min(4096, parsed) : DEFAULT_MAX_FILE_SIZE_KB;
                setSizeInputDraft(String(clamped));
                if (clamped !== maxFileSizeKb) {
                  onFilterOptionsChange({ ...filterOptions, maxFileSizeKb: clamped });
                }
              }}
              className="h-7 w-20 rounded border border-border-subtle bg-bg-surface px-2 font-mono text-xs text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-accent"
            />
          </div>
        </div>
      </div>

      {/* Monorepo package checkboxes */}
      {detectedPackages.length > 0 && (
        <div className="rounded border border-border-subtle bg-bg-canvas p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-secondary uppercase">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Monorepo Packages ({detectedPackages.length})</span>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {detectedPackages.map((pkg) => {
              const checked = isPackageChecked(pkg.rootPath);
              const checkboxId = `pkg-${pkg.id}`;
              return (
                <label
                  key={pkg.id}
                  htmlFor={checkboxId}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded border border-border-subtle bg-bg-surface px-2.5 py-1.5 hover:border-accent/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      id={checkboxId}
                      type="checkbox"
                      checked={checked}
                      disabled={isIndexing}
                      onChange={() => handleTogglePackage(pkg.rootPath)}
                      className="h-3.5 w-3.5 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    <span className="truncate font-mono font-medium text-ink-primary">
                      {pkg.name}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-secondary">
                    {pkg.rootPath}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Languages & WASM grammars */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
            Languages
          </div>
          {languageEntries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {languageEntries.map(([lang, count]) => (
                <span
                  key={lang}
                  className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-primary tabular-nums"
                >
                  {lang}: {count}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-secondary">No files selected</p>
          )}
        </div>

        <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
            WASM Grammars Needed
          </div>
          {budget.wasmGrammarsNeeded.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {budget.wasmGrammarsNeeded.map((grammar) => (
                <span
                  key={grammar}
                  className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[11px] text-accent"
                >
                  {grammar}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-secondary">None (line/regex fallback)</p>
          )}
        </div>
      </div>

      {/* Largest files & Skipped dirs */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
            <FolderCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Largest Files</span>
          </div>
          {budget.largestFiles.length > 0 ? (
            <ul className="max-h-28 space-y-1 overflow-y-auto font-mono text-[11px]">
              {budget.largestFiles.slice(0, 5).map((entry) => (
                <li key={entry.path} className="flex items-center justify-between gap-2">
                  <span className="truncate text-ink-primary" title={entry.path}>
                    {entry.path}
                  </span>
                  <span className="shrink-0 text-ink-secondary tabular-nums">
                    {entry.lineCount}L · {formatKb(entry.sizeBytes)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-ink-secondary">None</p>
          )}
        </div>

        <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-ink-secondary uppercase">
            <FolderX className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Skipped Directories</span>
          </div>
          {budget.skippedDirs.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {budget.skippedDirs.map((dir) => (
                <span
                  key={dir}
                  className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary"
                >
                  {dir}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-secondary">No ignored directories detected</p>
          )}
        </div>
      </div>

      {/* Indexing error */}
      {error && (
        <div
          role="alert"
          className="rounded border border-status-critical/40 bg-status-critical/10 px-3 py-2 text-xs text-status-critical"
        >
          {error}
        </div>
      )}

      {/* Progress bar */}
      {(isIndexing || progress) && progress && (
        <div
          data-testid="indexing-progress"
          className="rounded border border-border-subtle bg-bg-elevated p-2.5"
        >
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-ink-primary">
              {STAGE_LABELS[progress.stage] ?? progress.stage}
            </span>
            <span className="font-mono text-ink-secondary tabular-nums">
              {progress.completed}/{progress.total}
            </span>
          </div>
          <progress
            value={progress.completed}
            max={progressMax}
            aria-label={STAGE_LABELS[progress.stage] ?? 'Indexing progress'}
            className="h-2 w-full overflow-hidden rounded bg-bg-canvas accent-accent"
          />
          {progress.currentFile && (
            <p className="mt-1 truncate font-mono text-[10px] text-ink-secondary">
              {progress.currentFile}
            </p>
          )}
        </div>
      )}

      {/* Primary Action */}
      <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
        <button
          type="button"
          disabled={budget.includedFiles === 0 || isIndexing}
          onClick={() => onIndexRepo(filtered.includedFiles, budget)}
          className="inline-flex h-8 items-center gap-1.5 rounded border border-accent bg-accent px-3.5 text-xs font-medium text-bg-canvas hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {isResync ? 'Re-Sync Repository' : 'Index Repository'}
        </button>
      </div>
    </div>
  );
}
