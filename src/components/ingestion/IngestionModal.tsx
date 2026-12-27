import {
  FileCode2,
  FolderOpen,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  estimateIndexBudget,
  filterRepoFiles,
  ingestDirectoryHandle,
  ingestSampleRepo,
  ingestSnippet,
  ingestZipArchive,
  type IngestedRepo,
  type IngestionFilterOptions,
  type ReadOnlyDirectoryHandle,
} from '@/engine/ingestion';
import { SAMPLE_REPOS } from '@/samples';
import { PreIndexBudgetView } from './PreIndexBudgetView';
import {
  SAMPLE_DEFECT_META,
  type IngestionModalProps,
  type IngestionSourceTab,
} from './types';

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' }) => Promise<ReadOnlyDirectoryHandle>;
}

const SOURCE_TABS: readonly { id: IngestionSourceTab; label: string }[] = [
  { id: 'folder', label: 'Local Folder' },
  { id: 'zip', label: '.zip Archive' },
  { id: 'snippet', label: 'Paste Snippet' },
  { id: 'samples', label: 'Sample Repos' },
];

export function IngestionModal({
  open,
  onClose,
  onIngested,
  onConfirmIndex,
  initialTab = 'samples',
  initialRepo = null,
  initialZipFile = null,
  isResync = false,
  isIndexing = false,
  progress = null,
  error = null,
}: IngestionModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handledInitialZipRef = useRef<File | null>(null);
  const titleId = useId();
  const snippetNameId = useId();
  const snippetCodeId = useId();
  const tabIdPrefix = useId();

  const [activeTab, setActiveTab] = useState<IngestionSourceTab>(initialTab);
  const [stagedRepo, setStagedRepo] = useState<IngestedRepo | null>(initialRepo);
  const [stagedDirHandle, setStagedDirHandle] = useState<ReadOnlyDirectoryHandle | undefined>(
    undefined,
  );
  const [filterOptions, setFilterOptions] = useState<IngestionFilterOptions>({
    skipTests: false,
    skipGenerated: false,
    maxFileSizeKb: 512,
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [snippetFileName, setSnippetFileName] = useState('src/snippet.ts');
  const [snippetCode, setSnippetCode] = useState('');

  const supportsDirectoryPicker = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function',
    [],
  );

  // Sync stagedRepo when parent supplies initialRepo (e.g. direct re-sync), and release staged
  // repo file payloads as soon as the modal closes so raw buffers are not retained in memory.
  useEffect(() => {
    if (open) {
      setStagedRepo(initialRepo);
      setStagedDirHandle(undefined);
      setActiveTab(initialTab);
      setLocalError(null);
    } else {
      setStagedRepo(null);
      setStagedDirHandle(undefined);
      handledInitialZipRef.current = null;
    }
  }, [open, initialRepo, initialTab]);

  // Auto-stage a .zip archive dropped on WelcomeCanvas when the modal opens with initialZipFile.
  useEffect(() => {
    if (!open || !initialZipFile || handledInitialZipRef.current === initialZipFile) {
      return;
    }
    handledInitialZipRef.current = initialZipFile;
    let cancelled = false;
    setActiveTab('zip');
    setLocalError(null);
    setIsLoadingSource(true);
    void (async () => {
      try {
        const buffer = await initialZipFile.arrayBuffer();
        const repo = await ingestZipArchive(new Uint8Array(buffer), initialZipFile.name, {
          maxFileSizeKb: 4096,
        });
        if (!cancelled) {
          setStagedRepo(repo);
          setStagedDirHandle(undefined);
          setFilterOptions({ skipTests: false, skipGenerated: false, maxFileSizeKb: 512 });
          setLocalError(null);
          onIngested?.(repo);
        }
      } catch (err) {
        if (!cancelled) {
          setLocalError(err instanceof Error ? err.message : 'Failed to extract .zip archive.');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSource(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, initialZipFile, onIngested]);

  // Manage native <dialog> modal open/close state cleanly.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.open = true;
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for browsers lacking <dialog closedby="any"> (e.g. Safari).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') {
      return;
    }
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    let pressedOutside = false;
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleStageRepo = (repo: IngestedRepo, dirHandle?: ReadOnlyDirectoryHandle) => {
    setStagedRepo(repo);
    setStagedDirHandle(dirHandle);
    setFilterOptions({ skipTests: false, skipGenerated: false, maxFileSizeKb: 512 });
    setLocalError(null);
    onIngested?.(repo);
  };

  const handlePickFolder = async () => {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) {
      setLocalError('Directory picker is not supported in this browser.');
      return;
    }

    setLocalError(null);
    setIsLoadingSource(true);
    try {
      // Strictly read-only handle request; stage up to the Pre-Index slider max (4096 KB)
      // so the user can include 512–4096 KB files dynamically on the Pre-Index Filter screen.
      const dirHandle = await picker({ mode: 'read' });
      const repo = await ingestDirectoryHandle(dirHandle, { maxFileSizeKb: 4096 });
      handleStageRepo(repo, dirHandle);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setLocalError(err instanceof Error ? err.message : 'Failed to read local directory.');
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleZipFile = async (file: File) => {
    setLocalError(null);
    setIsLoadingSource(true);
    try {
      const buffer = await file.arrayBuffer();
      const repo = await ingestZipArchive(new Uint8Array(buffer), file.name, {
        maxFileSizeKb: 4096,
      });
      handleStageRepo(repo);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to extract .zip archive.');
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragActive(false);
    const file = event.dataTransfer.files[0];
    if (!file) {
      return;
    }
    void handleZipFile(file);
  };

  const handlePreviewSnippet = async () => {
    if (!snippetCode.trim()) {
      setLocalError('Paste some source code before previewing.');
      return;
    }
    setLocalError(null);
    setIsLoadingSource(true);
    try {
      const repo = await ingestSnippet(snippetCode, snippetFileName.trim() || 'snippet.ts');
      handleStageRepo(repo);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to prepare snippet.');
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleLoadSample = async (sampleId: string) => {
    setLocalError(null);
    setIsLoadingSource(true);
    try {
      const repo = await ingestSampleRepo(sampleId);
      handleStageRepo(repo);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to load sample repository.');
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SOURCE_TABS.findIndex((t) => t.id === activeTab);
    if (index < 0) {
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % SOURCE_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + SOURCE_TABS.length) % SOURCE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SOURCE_TABS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    const nextTab = SOURCE_TABS[nextIndex];
    if (!nextTab) {
      return;
    }
    event.preventDefault();
    setActiveTab(nextTab.id);
    document.getElementById(`${tabIdPrefix}-${nextTab.id}`)?.focus();
  };

  const combinedError = error ?? localError;

  const handleConfirm = () => {
    if (!stagedRepo) {
      return;
    }
    const mergedOptions: IngestionFilterOptions = {
      ...filterOptions,
      gitignoreContents: stagedRepo.gitignoreContents,
    };
    const filtered = filterRepoFiles(stagedRepo.files, mergedOptions);
    const budget = estimateIndexBudget(stagedRepo.files, mergedOptions);
    void onConfirmIndex({
      repo: stagedRepo,
      files: filtered.includedFiles,
      budget,
      filterOptions: mergedOptions,
      isResync,
      ...(stagedDirHandle ? { directoryHandle: stagedDirHandle } : {}),
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-2xl flex-col overflow-hidden rounded border border-border-subtle bg-bg-surface p-0 text-ink-primary overscroll-contain open:flex backdrop:overflow-hidden backdrop:bg-bg-canvas/75 backdrop:backdrop-blur-[2px] backdrop:overscroll-contain"
    >
      {/* Modal header */}
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
        <div>
          <h2 id={titleId} className="text-sm font-semibold text-ink-primary">
            {isResync ? 'Re-Sync Repository' : 'Import Repository'}
          </h2>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-status-verified">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Strictly read-only — zero uploads, zero disk mutations</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close modal"
          className="inline-flex h-7 w-7 items-center justify-center rounded border border-border-subtle bg-bg-elevated text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Modal body */}
      <div className="max-h-[78vh] overflow-y-auto p-4">
        {stagedRepo ? (
          <PreIndexBudgetView
            repoName={stagedRepo.name}
            rawFiles={stagedRepo.files}
            filterOptions={filterOptions}
            onFilterOptionsChange={setFilterOptions}
            gitignoreContents={stagedRepo.gitignoreContents}
            onIndexRepo={() => handleConfirm()}
            onBack={isResync ? undefined : () => setStagedRepo(null)}
            isResync={isResync}
            isIndexing={isIndexing}
            progress={progress}
            error={combinedError}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {/* Source tabs */}
            <div
              role="tablist"
              aria-label="Repository sources"
              onKeyDown={handleTabKeyDown}
              className="flex flex-nowrap overflow-x-auto border-b border-border-subtle"
            >
              {SOURCE_TABS.map((tab) => {
                const selected = tab.id === activeTab;
                return (
                  <button
                    key={tab.id}
                    id={`${tabIdPrefix}-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setLocalError(null);
                    }}
                    className={`shrink-0 border-b-2 px-3 py-2 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                      selected
                        ? 'border-accent text-ink-primary font-medium'
                        : 'border-transparent text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {combinedError && (
              <div
                role="alert"
                className="rounded border border-status-critical/40 bg-status-critical/10 px-3 py-2 text-xs text-status-critical"
              >
                {combinedError}
              </div>
            )}

            {/* Tab 1: Local Folder */}
            <div role="tabpanel" aria-labelledby={`${tabIdPrefix}-folder`} hidden={activeTab !== 'folder'}>
              <div className="flex flex-col items-start gap-3 rounded border border-border-subtle bg-bg-canvas p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-ink-primary">
                  <FolderOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>Open a Local Folder (Read-Only)</span>
                </div>
                <p className="text-xs leading-relaxed text-ink-secondary">
                  Uses the browser File System Access API with{' '}
                  <code className="font-mono text-ink-primary">mode: &apos;read&apos;</code> so no
                  source files are ever uploaded or modified.
                </p>
                {!supportsDirectoryPicker && (
                  <div className="w-full rounded border border-status-repaired/40 bg-status-repaired/10 px-3 py-2 text-xs text-status-repaired">
                    The local directory picker (<code className="font-mono">showDirectoryPicker</code>)
                    is not supported in this browser. Switch to the <strong>.zip Archive</strong> or{' '}
                    <strong>Paste Snippet</strong> tab to import code locally.
                  </div>
                )}
                <button
                  type="button"
                  disabled={!supportsDirectoryPicker || isLoadingSource}
                  onClick={() => void handlePickFolder()}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-accent bg-accent px-3 text-xs font-medium text-bg-canvas hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Local Folder
                </button>
              </div>
            </div>

            {/* Tab 2: ZIP Archive */}
            <div role="tabpanel" aria-labelledby={`${tabIdPrefix}-zip`} hidden={activeTab !== 'zip'}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragActive(true);
                }}
                onDragLeave={() => setIsDragActive(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center gap-2 rounded border border-dashed p-8 text-center transition-colors ${
                  isDragActive
                    ? 'border-accent bg-accent/10'
                    : 'border-border-subtle bg-bg-canvas'
                }`}
              >
                <Upload className="h-6 w-6 text-accent" aria-hidden="true" />
                <p className="text-xs font-medium text-ink-primary">
                  Drop a .zip archive here
                </p>
                <p className="text-[11px] text-ink-secondary">
                  Extracted safely in-browser via async <code className="font-mono">fflate</code>{' '}
                  pre-decompression filtering. Ignores <code className="font-mono">node_modules</code>,{' '}
                  <code className="font-mono">.git</code>, binaries, and path traversal.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  aria-label="Choose .zip archive"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void handleZipFile(file);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isLoadingSource}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 inline-flex h-8 items-center gap-1.5 rounded border border-border-subtle bg-bg-elevated px-3 text-xs font-medium text-ink-primary hover:border-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Choose .zip File
                </button>
              </div>
            </div>

            {/* Tab 3: Paste Snippet */}
            <div role="tabpanel" aria-labelledby={`${tabIdPrefix}-snippet`} hidden={activeTab !== 'snippet'}>
              <form
                className="flex flex-col gap-3 rounded border border-border-subtle bg-bg-canvas p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handlePreviewSnippet();
                }}
              >
                <div className="flex flex-col gap-1">
                  <label htmlFor={snippetNameId} className="text-xs font-medium text-ink-primary">
                    File name
                  </label>
                  <input
                    id={snippetNameId}
                    type="text"
                    value={snippetFileName}
                    onChange={(e) => setSnippetFileName(e.target.value)}
                    placeholder="src/example.ts"
                    className="h-8 rounded border border-border-subtle bg-bg-surface px-2.5 font-mono text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={snippetCodeId} className="text-xs font-medium text-ink-primary">
                    Source code
                  </label>
                  <textarea
                    id={snippetCodeId}
                    rows={7}
                    value={snippetCode}
                    onChange={(e) => setSnippetCode(e.target.value)}
                    placeholder="Paste TypeScript, JavaScript, or Python code..."
                    className="w-full rounded border border-border-subtle bg-bg-surface p-2.5 font-mono text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isLoadingSource}
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-accent bg-accent px-3 text-xs font-medium text-bg-canvas hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Preview Snippet
                  </button>
                </div>
              </form>
            </div>

            {/* Tab 4: Sample Repos */}
            <div role="tabpanel" aria-labelledby={`${tabIdPrefix}-samples`} hidden={activeTab !== 'samples'}>
              <div className="grid gap-3 sm:grid-cols-2">
                {SAMPLE_REPOS.map((repo) => {
                  const meta = SAMPLE_DEFECT_META[repo.id];
                  return (
                    <article
                      key={repo.id}
                      data-testid={`sample-card-${repo.id}`}
                      className="flex flex-col justify-between gap-3 rounded border border-border-subtle bg-bg-canvas p-3.5"
                    >
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="flex items-center gap-1.5 font-mono text-sm font-semibold text-ink-primary">
                            <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                            {repo.name}
                          </h3>
                          <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                            {repo.files.length} files
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-ink-secondary">
                          {repo.description}
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {repo.languages.map((lang) => (
                            <span
                              key={lang}
                              className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-primary"
                            >
                              {lang}
                            </span>
                          ))}
                        </div>
                        {meta && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {meta.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 font-mono text-[10px] text-status-repaired"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isLoadingSource}
                        onClick={() => void handleLoadSample(repo.id)}
                        className="inline-flex h-8 w-full items-center justify-center rounded border border-accent bg-accent/10 px-3 text-xs font-medium text-accent hover:bg-accent/20 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        Load {repo.name}
                      </button>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
