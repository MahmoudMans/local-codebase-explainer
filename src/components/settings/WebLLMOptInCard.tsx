import { useId } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  WEBLLM_MODEL_CATALOG,
  type WebGpuSupportStatus,
  type WebLLMClientStatus,
  type WebLLMModelCatalogEntry,
  type WebLLMProgressReport,
} from '@/engine/llm/webllm';
import './settings.css';

export interface WebLLMOptInCardProps {
  webGpuStatus: WebGpuSupportStatus | null;
  checkingWebGpu?: boolean;
  catalog?: readonly WebLLMModelCatalogEntry[];
  selectedModelId: string;
  loadedModelId: string | null;
  status: WebLLMClientStatus;
  progress: WebLLMProgressReport | null;
  error?: string | null;
  optedIn: boolean;
  onOptInChange: (optedIn: boolean) => void;
  onSelectModel: (modelId: string) => void;
  onLoadModel: (modelId: string) => void;
  onUnloadModel: () => void;
  onRecheckWebGpu?: () => void;
}

function formatContextTokens(tokens: number): string {
  if (tokens >= 1024 && tokens % 1024 === 0) {
    return `${tokens / 1024}K`;
  }
  return tokens.toLocaleString();
}

export function WebLLMOptInCard({
  webGpuStatus,
  checkingWebGpu = false,
  catalog = WEBLLM_MODEL_CATALOG,
  selectedModelId,
  loadedModelId,
  status,
  progress,
  error,
  optedIn,
  onOptInChange,
  onSelectModel,
  onLoadModel,
  onUnloadModel,
  onRecheckWebGpu,
}: WebLLMOptInCardProps) {
  const headingId = useId();
  const selectId = useId();
  const optInId = useId();
  const warningId = useId();

  const selectedEntry =
    catalog.find((entry) => entry.modelId === selectedModelId) ?? catalog[0];
  const isBusyLoading = status === 'loading';
  const isUnloading = status === 'unloading';
  const isCurrentLoaded = loadedModelId !== null && loadedModelId === selectedModelId;
  const canLoad =
    optedIn &&
    Boolean(webGpuStatus?.supported) &&
    !checkingWebGpu &&
    !isBusyLoading &&
    !isUnloading &&
    !isCurrentLoaded;

  const progressPercent = progress
    ? Math.min(100, Math.max(0, Math.round(progress.progress * 100)))
    : 0;
  const showProgress = isBusyLoading || (progress !== null && progressPercent > 0);

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded border border-border-subtle bg-bg-elevated p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={headingId} className="m-0 flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            Browser WebLLM (Mode B — WebGPU)
          </h3>
          <p className="mt-0.5 text-[11px] text-ink-secondary">
            Strictly opt-in local inference inside your browser tab via an isolated worker.
          </p>
        </div>
        {loadedModelId && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-status-verified/40 bg-status-verified/10 px-1.5 py-0.5 text-[10px] font-medium text-status-verified">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            Loaded
          </span>
        )}
      </div>

      {/* WebGPU Support Banner */}
      <div
        role="status"
        className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-2 text-[11px] ${
          checkingWebGpu || webGpuStatus === null
            ? 'border-border-subtle bg-bg-canvas text-ink-secondary'
            : webGpuStatus.supported
              ? 'border-status-verified/40 bg-status-verified/10 text-status-verified'
              : 'border-status-critical/40 bg-status-critical/10 text-status-critical'
        }`}
      >
        <div className="flex min-w-0 items-start gap-1.5">
          {checkingWebGpu || webGpuStatus === null ? (
            <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : webGpuStatus.supported ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="font-medium">
              {checkingWebGpu || webGpuStatus === null
                ? 'Checking WebGPU support…'
                : webGpuStatus.supported
                  ? 'WebGPU Available'
                  : 'WebGPU Unavailable'}
            </div>
            {webGpuStatus?.supported && (
              <div className="mt-0.5 text-[10px] text-ink-secondary">
                {webGpuStatus.adapterVendor ? `Adapter: ${webGpuStatus.adapterVendor}` : 'Compatible GPU adapter detected'}
                {webGpuStatus.hasShaderF16 ? ' • shader-f16 enabled' : ''}
              </div>
            )}
            {!checkingWebGpu && webGpuStatus && !webGpuStatus.supported && webGpuStatus.reason && (
              <div className="mt-0.5 text-[10px] text-ink-primary/90">{webGpuStatus.reason}</div>
            )}
          </div>
        </div>
        {onRecheckWebGpu && (
          <button
            type="button"
            onClick={onRecheckWebGpu}
            disabled={checkingWebGpu}
            aria-label="Re-check WebGPU"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 py-1 text-[10px] font-medium text-ink-primary hover:border-accent/60 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${checkingWebGpu ? 'animate-spin' : ''}`} aria-hidden="true" />
            Re-check
          </button>
        )}
      </div>

      {/* Model Selector */}
      <div className="space-y-1">
        <label htmlFor={selectId} className="block text-[11px] font-medium text-ink-primary">
          Browser Model
        </label>
        <select
          id={selectId}
          value={selectedEntry?.modelId ?? selectedModelId}
          onChange={(event) => onSelectModel(event.target.value)}
          disabled={isBusyLoading || isUnloading}
          className="w-full rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {catalog.map((entry) => (
            <option key={entry.modelId} value={entry.modelId}>
              {entry.displayName} — {entry.downloadSizeMb} MB / ~{entry.estimatedVramGb.toFixed(1)} GB VRAM
            </option>
          ))}
        </select>
      </div>

      {/* Explicit Download Size & VRAM Warning */}
      {selectedEntry && (
        <div
          id={warningId}
          className="space-y-1.5 rounded border border-status-repaired/40 bg-status-repaired/10 px-2.5 py-2 text-[11px]"
        >
          <div className="flex items-center gap-1.5 font-medium text-status-repaired">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Download Size &amp; VRAM Warning
          </div>
          <div className="grid grid-cols-3 gap-2 font-mono text-[10px] tabular-nums text-ink-primary">
            <div>
              <span className="block font-sans text-ink-secondary">Download</span>
              <strong>{selectedEntry.downloadSizeMb} MB</strong>
            </div>
            <div>
              <span className="block font-sans text-ink-secondary">Est. VRAM</span>
              <strong>{selectedEntry.estimatedVramGb.toFixed(1)} GB</strong>
            </div>
            <div>
              <span className="block font-sans text-ink-secondary">Context</span>
              <strong>{formatContextTokens(selectedEntry.contextWindow)}</strong>
            </div>
          </div>
          <p className="m-0 text-[10px] text-ink-secondary">{selectedEntry.recommendedFor}</p>
        </div>
      )}

      {/* Explicit Opt-In Confirmation */}
      <label
        htmlFor={optInId}
        className="flex cursor-pointer items-start gap-2 rounded border border-border-subtle bg-bg-canvas px-2.5 py-2 text-[11px] text-ink-primary"
      >
        <input
          id={optInId}
          type="checkbox"
          checked={optedIn}
          onChange={(event) => onOptInChange(event.target.checked)}
          aria-describedby={selectedEntry ? warningId : undefined}
          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
        />
        <span>
          I understand model weights will download once and cache locally in my browser. Source
          code never leaves this device.
        </span>
      </label>

      {/* Progress Bar */}
      {showProgress && progress && (
        <div className="space-y-1 rounded border border-border-subtle bg-bg-canvas px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-ink-primary">
              {isBusyLoading ? 'Downloading & compiling shaders…' : 'Initialization status'}
            </span>
            <span className="font-mono tabular-nums text-ink-secondary">{progressPercent}%</span>
          </div>
          <progress
            className="ce-progress"
            max={100}
            value={progressPercent}
            aria-label="Model download progress"
          />
          <p className="m-0 truncate font-mono text-[10px] text-ink-secondary" title={progress.text}>
            {progress.text}
          </p>
        </div>
      )}

      {/* Inline Error Alert */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-1.5 rounded border border-status-critical/40 bg-status-critical/10 px-2.5 py-2 text-[11px] text-status-critical"
        >
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => onLoadModel(selectedEntry?.modelId ?? selectedModelId)}
          disabled={!canLoad}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isBusyLoading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Loading…
            </>
          ) : isCurrentLoaded ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Model Loaded
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Load Model
            </>
          )}
        </button>

        {loadedModelId !== null && (
          <button
            type="button"
            onClick={onUnloadModel}
            disabled={isUnloading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border-subtle bg-bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-primary hover:border-status-critical/60 hover:text-status-critical focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {isUnloading ? 'Unloading…' : 'Unload Model'}
          </button>
        )}
      </div>
    </section>
  );
}
