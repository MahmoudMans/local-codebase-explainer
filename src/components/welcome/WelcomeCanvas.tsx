import { useId, useState, type DragEvent } from 'react';
import {
  ArrowRight,
  Cpu,
  FolderOpen,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  WifiOff,
} from 'lucide-react';

export interface WelcomeCanvasProps {
  onOpenImport: () => void;
  onLoadSample: (sampleId: 'mini-api' | 'py-service') => void;
  onOpenReplay: () => void;
  onDropZipFile?: (file: File) => void;
  isLoadingSample?: boolean;
}

interface SampleCardDescriptor {
  id: 'mini-api' | 'py-service';
  name: string;
  meta: string;
  summary: string;
  tags: readonly string[];
  buttonLabel: string;
}

const SAMPLE_CARDS: readonly SampleCardDescriptor[] = [
  {
    id: 'mini-api',
    name: 'mini-api',
    meta: 'TypeScript / Node · 15 files',
    summary:
      'Express routes, a 3-file runtime cycle (A→B→C→A), a type-only cycle, a high-CC function, and SQL & secret smells.',
    tags: ['SEC-001', 'SEC-003', 'ARCH-001', 'ARCH-003'],
    buttonLabel: 'Load mini-api',
  },
  {
    id: 'py-service',
    name: 'py-service',
    meta: 'Python / FastAPI · 10 files',
    summary:
      'FastAPI route handlers, service dependency graph, circular import, empty except: pass, and pre-scan findings.',
    tags: ['SEC-001', 'SEC-003', 'ARCH-001', 'BUG-001'],
    buttonLabel: 'Load py-service',
  },
];

function isZipArchiveFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return (
    lowerName.endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed'
  );
}

export function WelcomeCanvas({
  onOpenImport,
  onLoadSample,
  onOpenReplay,
  onDropZipFile,
  isLoadingSample = false,
}: WelcomeCanvasProps) {
  const [isDragActive, setIsDragActive] = useState(false);
  const samplesHeadingId = useId();
  const showcaseHeadingId = useId();

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (!isDragActive) {
      setIsDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    const related = event.relatedTarget;
    if (related instanceof Node && event.currentTarget.contains(related)) {
      return;
    }
    setIsDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragActive(false);
    const droppedFile = event.dataTransfer?.files?.[0];
    if (droppedFile && isZipArchiveFile(droppedFile) && onDropZipFile) {
      onDropZipFile(droppedFile);
      return;
    }
    onOpenImport();
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-bg-canvas text-ink-primary">
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-6 px-5 py-8 sm:px-8 sm:py-10">
        {/* Editorial Hero */}
        <div className="ce-float-in flex flex-col items-center gap-3 text-center">
          <p className="m-0 inline-flex items-center gap-2 rounded-full border border-border-subtle bg-bg-elevated px-3 py-1 text-[11px] font-medium text-ink-secondary">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-verified" aria-hidden="true" />
            <span>No repository loaded · 100% Local &amp; Read-Only</span>
          </p>

          <h1 className="m-0 max-w-2xl text-balance text-2xl font-semibold leading-[1.2] tracking-tight text-ink-primary sm:text-3xl">
            Understand any codebase in minutes — privately on your machine.
          </h1>

          <p className="m-0 max-w-xl text-sm leading-relaxed text-ink-secondary">
            Parse source code locally with WASM AST indexing, explore call graphs and findings, and
            ask grounded questions with $0 local Ollama, optional WebGPU, or Offline Replay — zero
            uploads and zero writes to disk.
          </p>
        </div>

        {/* Tactile Drop / Open Card */}
        <section
          aria-label="Import a local repository"
          data-testid="welcome-drop-card"
          data-drag-active={isDragActive ? 'true' : 'false'}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-between gap-4 rounded-md border border-dashed px-6 py-5 shadow-[var(--ce-specular),var(--ce-shadow-sm)] transition-colors sm:flex-row sm:text-left ${
            isDragActive
              ? 'border-accent bg-bg-elevated'
              : 'border-border-subtle bg-bg-surface'
          }`}
        >
          <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
            <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-elevated text-accent">
              {isDragActive ? (
                <Upload className="h-5 w-5" aria-hidden="true" />
              ) : (
                <FolderOpen className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-0.5">
              <p className="m-0 text-sm font-medium text-ink-primary">
                {isDragActive
                  ? 'Drop .zip archive to inspect locally'
                  : 'Drop a .zip archive or open a local repository'}
              </p>
              <p className="m-0 text-xs text-ink-secondary">
                Folder / .zip / Paste — processed strictly read-only in your browser.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-md border border-accent bg-accent px-4 py-2 text-xs font-medium text-bg-canvas transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open / Import Repo</span>
          </button>
        </section>

        {/* Built-In Sample Starters */}
        <section aria-labelledby={samplesHeadingId} className="space-y-3">
          <h2
            id={samplesHeadingId}
            className="m-0 text-xs font-semibold tracking-wider text-ink-secondary uppercase"
          >
            Explore a Built-In Sample
          </h2>

          <div className="grid gap-3 md:grid-cols-2">
            {SAMPLE_CARDS.map((sample) => (
              <article
                key={sample.id}
                className="flex flex-col gap-3 rounded-md border border-border-subtle bg-bg-surface p-4 shadow-[var(--ce-specular),var(--ce-shadow-sm)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="m-0 font-mono text-sm font-semibold text-ink-primary">
                    {sample.name}
                  </h3>
                  <span className="rounded border border-border-subtle bg-bg-elevated px-2 py-0.5 font-mono text-[10px] font-medium text-ink-secondary tabular-nums">
                    {sample.meta}
                  </span>
                </div>

                <p className="m-0 text-xs leading-relaxed text-ink-secondary">{sample.summary}</p>

                <div className="flex flex-wrap gap-1.5">
                  {sample.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                <div className="mt-auto pt-1">
                  <button
                    type="button"
                    disabled={isLoadingSample}
                    aria-busy={isLoadingSample ? 'true' : undefined}
                    onClick={() => onLoadSample(sample.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-bg-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {isLoadingSample ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{sample.buttonLabel}</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Mode C Showcase CTA */}
        <section
          aria-labelledby={showcaseHeadingId}
          className="flex flex-col items-start justify-between gap-4 rounded-md border border-accent/50 bg-bg-surface p-4 shadow-[var(--ce-specular),var(--ce-shadow-sm)] sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-elevated text-accent">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <h2
                id={showcaseHeadingId}
                className="m-0 text-sm font-semibold text-ink-primary"
              >
                Tour Interactive Showcase (Zero Setup)
              </h2>
              <p className="m-0 text-xs leading-relaxed text-ink-secondary">
                Inspect a complete pre-recorded mini-api walkthrough with verified citations,
                architecture diagrams, and triaged findings — zero GPU and zero Ollama required.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenReplay}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-accent bg-bg-elevated px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Start Interactive Tour</span>
          </button>
        </section>

        {/* Privacy Footnote */}
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 text-[11px] text-ink-secondary">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-verified" aria-hidden="true" />
            Read-only access · Zero disk writes
          </span>
          <span className="inline-flex items-center gap-1.5">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            Zero telemetry or external uploads
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            Lazy local WASM AST engine
          </span>
        </div>
      </div>
    </div>
  );
}
