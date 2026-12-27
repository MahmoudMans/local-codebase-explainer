import { useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Gauge,
  Globe,
  RefreshCw,
  ShieldAlert,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { DEFAULT_RAM_TIER_RECOMMENDATIONS } from './types';
import type {
  OllamaConnectionStatus,
  OllamaDiagnostics,
  RamTierRecommendation,
} from './types';
import './diagnostics.css';

export interface OllamaDiagnosticsDrawerProps {
  open: boolean;
  diagnostics: OllamaDiagnostics;
  selectedModel?: string;
  selectedFastModel?: string;
  ramRecommendations?: readonly RamTierRecommendation[];
  isBenchmarkRunning?: boolean;
  onClose: () => void;
  onRecheck: () => void;
  onSelectModel?: (modelName: string) => void;
  onSelectRamTier?: (tier: RamTierRecommendation) => void;
  onRunBenchmark?: (modelName?: string) => void;
  onSwitchToWebLLM?: () => void;
  onSwitchToReplay?: () => void;
}

const STATUS_BADGE_MAP: Record<
  OllamaConnectionStatus,
  {
    label: string;
    className: string;
    Icon: typeof CheckCircle2;
  }
> = {
  connected: {
    label: 'Connected',
    className: 'border-status-verified/40 bg-status-verified/10 text-status-verified',
    Icon: CheckCircle2,
  },
  cors_blocked: {
    label: 'CORS Blocked',
    className: 'border-status-repaired/40 bg-status-repaired/10 text-status-repaired',
    Icon: ShieldAlert,
  },
  not_running: {
    label: 'Ollama Not Running',
    className: 'border-status-critical/40 bg-status-critical/10 text-status-critical',
    Icon: XCircle,
  },
  mixed_content_blocked: {
    label: 'HTTPS Mixed-Content Blocked',
    className: 'border-status-repaired/40 bg-status-repaired/10 text-status-repaired',
    Icon: AlertTriangle,
  },
  checking: {
    label: 'Checking…',
    className: 'border-accent/40 bg-accent/10 text-accent',
    Icon: RefreshCw,
  },
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const gb = bytes / 1_000_000_000;
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = bytes / 1_000_000;
  if (mb >= 1) {
    return `${Math.round(mb)} MB`;
  }
  return `${Math.round(bytes / 1_000)} KB`;
}

function formatContextLength(tokens?: number): string {
  if (!tokens) {
    return '—';
  }
  if (tokens >= 1024 && tokens % 1024 === 0) {
    return `${tokens / 1024}K`;
  }
  return tokens.toLocaleString();
}

interface CopyCommandCardProps {
  label: string;
  buttonLabel: string;
  command: string;
  copiedKey: string | null;
  itemKey: string;
  onCopy: (key: string, value: string) => void;
}

function CopyCommandCard({
  label,
  buttonLabel,
  command,
  copiedKey,
  itemKey,
  onCopy,
}: CopyCommandCardProps) {
  const isCopied = copiedKey === itemKey;
  return (
    <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-ink-secondary">{label}</span>
        <button
          type="button"
          onClick={() => onCopy(itemKey, command)}
          aria-label={isCopied ? `${label} copied` : buttonLabel}
          className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 text-[10px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          {isCopied ? (
            <>
              <Check className="h-3 w-3 text-status-verified" aria-hidden="true" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto rounded border border-border-subtle bg-bg-surface px-2 py-1.5 font-mono text-[11px] text-ink-primary">
        <code>{command}</code>
      </pre>
    </div>
  );
}

export function OllamaDiagnosticsDrawer({
  open,
  diagnostics,
  selectedModel,
  selectedFastModel,
  ramRecommendations = DEFAULT_RAM_TIER_RECOMMENDATIONS,
  isBenchmarkRunning = false,
  onClose,
  onRecheck,
  onSelectModel,
  onSelectRamTier,
  onRunBenchmark,
  onSwitchToWebLLM,
  onSwitchToReplay,
}: OllamaDiagnosticsDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closingFromPropRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Synchronize native <dialog> modal state cleanly (with jsdom attribute fallback).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open) {
      if (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)) {
        previousFocusRef.current = document.activeElement;
      }
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
      closeButtonRef.current?.focus();
    } else {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          closingFromPropRef.current = true;
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
        previousFocusRef.current = null;
      } else if (
        document.activeElement instanceof HTMLElement &&
        dialog.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
    }
  }, [open]);

  // Native cancel / close + fallback light-dismiss when closedby is unsupported.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    const handleClose = () => {
      dialog.returnValue = '';
      if (closingFromPropRef.current) {
        closingFromPropRef.current = false;
        return;
      }
      onCloseRef.current();
    };

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype;

    if (supportsClosedBy) {
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('cancel', handleCancel);
      };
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
      pressedOutside = dialog.open && isOutside(event);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && dialog.open && isOutside(event)) {
        onCloseRef.current();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleCopy = async (key: string, value: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        return;
      }
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setCopiedKey(null);
    }
  };

  const statusMeta = STATUS_BADGE_MAP[diagnostics.status];
  const StatusIcon = statusMeta.Icon;
  const showMixedContentCard =
    diagnostics.isHttpsOrigin || diagnostics.status === 'mixed_content_blocked';
  const highlightCorsCard =
    diagnostics.status === 'cors_blocked' || diagnostics.status === 'not_running';
  const closedByProps = { closedby: 'any' } as Record<string, string>;

  const activeBenchmarkTarget = selectedModel ?? diagnostics.models[0]?.name;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="ce-drawer text-xs"
      {...closedByProps}
    >
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-elevated px-4 py-3">
        <div className="min-w-0">
          <h2 id={titleId} className="m-0 text-sm font-semibold tracking-tight text-ink-primary">
            Ollama Diagnostics
          </h2>
          <p className="mt-0.5 truncate font-mono text-[11px] text-ink-secondary">
            {diagnostics.baseUrl}
          </p>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close diagnostics"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-bg-surface text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Live Connection Status */}
        <section aria-label="Connection status" className="space-y-2.5 rounded border border-border-subtle bg-bg-elevated p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium ${statusMeta.className}`}
            >
              <StatusIcon
                className={`h-3.5 w-3.5 shrink-0 ${diagnostics.status === 'checking' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {statusMeta.label}
            </span>

            <button
              type="button"
              onClick={onRecheck}
              disabled={diagnostics.status === 'checking'}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border-subtle bg-bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${diagnostics.status === 'checking' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Re-Check Connection
            </button>
          </div>

          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
            <dt className="text-ink-secondary">Origin</dt>
            <dd className="m-0 truncate text-ink-primary">{diagnostics.origin}</dd>
            <dt className="text-ink-secondary">Endpoint</dt>
            <dd className="m-0 truncate text-ink-primary">{diagnostics.baseUrl}</dd>
          </dl>

          {diagnostics.lastError && (
            <p
              role="alert"
              className="m-0 rounded border border-status-critical/40 bg-status-critical/10 px-2.5 py-1.5 text-[11px] text-status-critical"
            >
              {diagnostics.lastError}
            </p>
          )}
        </section>

        {/* HTTPS Mixed-Content Guidance */}
        {showMixedContentCard && (
          <section
            aria-label="HTTPS mixed-content guidance"
            className="space-y-2.5 rounded border border-status-repaired/40 bg-status-repaired/10 p-3"
          >
            <div className="flex items-start gap-2">
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-status-repaired" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="m-0 text-xs font-semibold text-ink-primary">
                  Hosted HTTPS Mixed-Content Blocking
                </h3>
                <p className="mt-1 mb-0 text-[11px] leading-relaxed text-ink-secondary">
                  Browsers block <code className="font-mono text-ink-primary">https://</code> pages from calling insecure <code className="font-mono text-ink-primary">http://localhost:11434</code>. Run this app locally for Mode A Ollama, or switch right now to zero-install in-browser modes:
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onSwitchToWebLLM && (
                <button
                  type="button"
                  onClick={onSwitchToWebLLM}
                  className="cursor-pointer rounded border border-accent bg-accent px-2.5 py-1 text-[11px] font-medium text-bg-canvas hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                >
                  Switch to Browser WebLLM
                </button>
              )}
              {onSwitchToReplay && (
                <button
                  type="button"
                  onClick={onSwitchToReplay}
                  className="cursor-pointer rounded border border-border-subtle bg-bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Switch to Interactive Replay
                </button>
              )}
            </div>
          </section>
        )}

        {/* Copyable OLLAMA_ORIGINS Setup Cards */}
        <section
          aria-label="CORS origin setup commands"
          className={`space-y-2 rounded border p-3 ${
            highlightCorsCard
              ? 'border-status-repaired/50 bg-status-repaired/5'
              : 'border-border-subtle bg-bg-elevated'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <h3 className="m-0 text-xs font-semibold text-ink-primary">
              OLLAMA_ORIGINS Setup Commands
            </h3>
          </div>
          <p className="m-0 text-[11px] text-ink-secondary">
            Start local Ollama with your active origin allowed so browser requests succeed without a proxy:
          </p>
          <div className="space-y-2">
            <CopyCommandCard
              label="macOS / Linux"
              buttonLabel="Copy macOS/Linux command"
              command={diagnostics.corsCommands.macosLinux}
              copiedKey={copiedKey}
              itemKey="macosLinux"
              onCopy={(key, val) => void handleCopy(key, val)}
            />
            <CopyCommandCard
              label="Windows PowerShell"
              buttonLabel="Copy Windows PowerShell command"
              command={diagnostics.corsCommands.windowsPowerShell}
              copiedKey={copiedKey}
              itemKey="windowsPowerShell"
              onCopy={(key, val) => void handleCopy(key, val)}
            />
          </div>
          <div role="status" aria-live="polite" className="sr-only">
            {copiedKey ? 'Command copied to clipboard' : ''}
          </div>
        </section>

        {/* Running Models & VRAM (/api/ps) */}
        <section aria-label="Loaded models and VRAM" className="space-y-2 rounded border border-border-subtle bg-bg-elevated p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <h3 className="m-0 text-xs font-semibold text-ink-primary">
                Loaded Models &amp; VRAM
              </h3>
            </div>
            <span className="font-mono text-[10px] text-ink-secondary">/api/ps</span>
          </div>

          {diagnostics.runningModels.length === 0 ? (
            <p className="m-0 text-[11px] text-ink-secondary">
              No models are currently resident in memory.
            </p>
          ) : (
            <ul className="m-0 list-none space-y-2 p-0">
              {diagnostics.runningModels.map((model) => {
                const vramPct =
                  model.sizeBytes > 0
                    ? Math.min(100, Math.round((model.sizeVramBytes / model.sizeBytes) * 100))
                    : 0;
                return (
                  <li
                    key={model.name}
                    className="rounded border border-border-subtle bg-bg-canvas p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[11px] font-medium text-ink-primary">
                        {model.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
                        {formatBytes(model.sizeVramBytes)} / {formatBytes(model.sizeBytes)} VRAM ({vramPct}%)
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-bg-elevated"
                    >
                      <div
                        className="h-full bg-status-verified"
                        style={{ width: `${vramPct}%` }}
                      />
                    </div>
                    {model.expiresAt && (
                      <p className="mt-1 mb-0 font-mono text-[10px] text-ink-secondary tabular-nums">
                        Expires: {model.expiresAt}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Installed Models (/api/tags) */}
        <section aria-label="Installed local models" className="space-y-2 rounded border border-border-subtle bg-bg-elevated p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <h3 className="m-0 text-xs font-semibold text-ink-primary">
                Installed Models
              </h3>
            </div>
            <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
              {diagnostics.models.length} found • /api/tags
            </span>
          </div>

          {diagnostics.models.length === 0 ? (
            <p className="m-0 text-[11px] text-ink-secondary">
              No local models discovered yet. Pull a coding model such as{' '}
              <code className="font-mono text-ink-primary">ollama pull qwen2.5-coder:7b</code>.
            </p>
          ) : (
            <ul className="m-0 list-none space-y-1.5 p-0">
              {diagnostics.models.map((model) => {
                const isSelected = selectedModel === model.name;
                return (
                  <li key={model.name}>
                    <button
                      type="button"
                      aria-label={`Select model ${model.name}`}
                      aria-pressed={isSelected}
                      onClick={() => onSelectModel?.(model.name)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-accent ${
                        isSelected
                          ? 'border-accent bg-accent/10'
                          : 'border-border-subtle bg-bg-canvas hover:border-accent/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[11px] font-medium text-ink-primary">
                            {model.name}
                          </span>
                          {isSelected && (
                            <span className="rounded border border-accent bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-bg-canvas">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="m-0 mt-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
                          {[
                            model.parameterSize,
                            model.quantization,
                            model.family,
                            model.contextLength ? `ctx ${formatContextLength(model.contextLength)}` : null,
                          ]
                            .filter(Boolean)
                            .join(' • ') || 'Local model'}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
                        {formatBytes(model.sizeBytes)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* RAM-Tier Recommended Models */}
        <section aria-label="RAM-tier recommended models" className="space-y-2 rounded border border-border-subtle bg-bg-elevated p-3">
          <h3 className="m-0 text-xs font-semibold text-ink-primary">
            Recommended Models by Machine RAM
          </h3>
          <div className="overflow-x-auto rounded border border-border-subtle bg-bg-canvas">
            <table className="w-full border-collapse text-left text-[11px]">
              <caption className="sr-only">
                Recommended local Ollama coding models and context windows by machine RAM tier
              </caption>
              <thead className="border-b border-border-subtle bg-bg-surface text-[10px] text-ink-secondary uppercase">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-semibold">RAM</th>
                  <th scope="col" className="px-2 py-1.5 font-semibold">Planner</th>
                  <th scope="col" className="px-2 py-1.5 font-semibold">Primary</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">num_ctx</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {ramRecommendations.map((rec) => {
                  const isActiveTier =
                    selectedModel === rec.primaryModel &&
                    (!selectedFastModel || selectedFastModel === rec.fastPlannerModel);
                  return (
                    <tr key={rec.tier} className={isActiveTier ? 'bg-accent/5' : ''}>
                      <th scope="row" className="whitespace-nowrap px-2 py-1.5 font-mono font-medium text-ink-primary">
                        {rec.tier}
                      </th>
                      <td className="px-2 py-1.5 font-mono text-[10px] text-ink-secondary">
                        {rec.fastPlannerModel}
                      </td>
                      <td className="px-2 py-1.5 font-mono text-[10px] text-ink-primary">
                        {rec.primaryModel}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-[10px] text-ink-secondary tabular-nums">
                        {formatContextLength(rec.recommendedNumCtx)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          aria-label={`Use ${rec.tier} tier`}
                          onClick={() => {
                            if (onSelectRamTier) {
                              onSelectRamTier(rec);
                            } else {
                              onSelectModel?.(rec.primaryModel);
                            }
                          }}
                          className="cursor-pointer rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          Use
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Live tok/s Benchmark Probe */}
        <section aria-label="Performance benchmark probe" className="space-y-2.5 rounded border border-border-subtle bg-bg-elevated p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <h3 className="m-0 text-xs font-semibold text-ink-primary">
                Live tok/s Benchmark Probe
              </h3>
            </div>

            <button
              type="button"
              onClick={() => onRunBenchmark?.(activeBenchmarkTarget)}
              disabled={isBenchmarkRunning || diagnostics.status !== 'connected' || !onRunBenchmark}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-accent bg-accent px-2.5 py-1 text-[11px] font-medium text-bg-canvas hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Gauge className="h-3 w-3" aria-hidden="true" />
              {isBenchmarkRunning ? 'Probing…' : 'Run Benchmark Probe'}
            </button>
          </div>

          {diagnostics.benchmark ? (
            <div className="grid grid-cols-3 gap-2 rounded border border-border-subtle bg-bg-canvas p-2.5">
              <div>
                <p className="m-0 text-[10px] text-ink-secondary">Throughput</p>
                <p className="m-0 mt-0.5 font-mono text-sm font-semibold text-status-verified tabular-nums">
                  {diagnostics.benchmark.tokensPerSec.toFixed(1)} tok/s
                </p>
              </div>
              <div>
                <p className="m-0 text-[10px] text-ink-secondary">Evaluated</p>
                <p className="m-0 mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                  {diagnostics.benchmark.evalCount} tokens
                </p>
              </div>
              <div>
                <p className="m-0 text-[10px] text-ink-secondary">Duration</p>
                <p className="m-0 mt-0.5 font-mono text-sm font-medium text-ink-primary tabular-nums">
                  {Math.round(diagnostics.benchmark.durationMs)} ms
                </p>
              </div>
              <p className="col-span-3 m-0 border-t border-border-subtle pt-1.5 font-mono text-[10px] text-ink-secondary">
                Model: {diagnostics.benchmark.model}
              </p>
            </div>
          ) : (
            <p className="m-0 text-[11px] text-ink-secondary">
              Measure local generation throughput against your active Ollama model before large multi-stage audits.
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
}
