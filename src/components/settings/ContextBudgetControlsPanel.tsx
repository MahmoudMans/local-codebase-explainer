import { useId } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  clampBudgetControls,
  getBudgetControlBounds,
  getTokenMeterState,
  type UserBudgetControls,
} from '@/engine/llm/webllm';
import type { RuntimeMode } from '@/types';

export interface ContextBudgetControlsPanelProps {
  mode: RuntimeMode;
  controls: UserBudgetControls;
  tokensUsed: number;
  stepsUsed?: number;
  onChange: (next: UserBudgetControls) => void;
  onReset: () => void;
}

const MODE_LABELS: Record<RuntimeMode, string> = {
  ollama: 'Mode A — Local Ollama',
  webllm: 'Mode B — Browser WebLLM',
  replay: 'Mode C — Static Replay',
};

interface SliderNumberFieldProps {
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onValueChange: (next: number) => void;
}

function SliderNumberField({
  label,
  unit,
  value,
  min,
  max,
  step,
  onValueChange,
}: SliderNumberFieldProps) {
  const rangeId = useId();
  const numberId = useId();

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={rangeId} className="text-[11px] font-medium text-ink-primary">
          {label}
        </label>
        <div className="flex items-center gap-1">
          <input
            id={numberId}
            aria-label={`${label} value`}
            type="number"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => onValueChange(Number(event.target.value))}
            className="w-20 rounded border border-border-subtle bg-bg-canvas px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          />
          {unit && <span className="text-[10px] text-ink-secondary">{unit}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-8 font-mono text-[10px] tabular-nums text-ink-secondary">{min}</span>
        <input
          id={rangeId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onValueChange(Number(event.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-accent focus-visible:outline-2 focus-visible:outline-accent"
        />
        <span className="w-10 text-right font-mono text-[10px] tabular-nums text-ink-secondary">
          {max}
        </span>
      </div>
    </div>
  );
}

export function ContextBudgetControlsPanel({
  mode,
  controls,
  tokensUsed,
  stepsUsed,
  onChange,
  onReset,
}: ContextBudgetControlsPanelProps) {
  const headingId = useId();
  const skeletonId = useId();
  const strictVerifyId = useId();

  const bounds = getBudgetControlBounds(mode);
  const meter = getTokenMeterState(tokensUsed, controls.maxEvidenceTokens);
  const safeTokensUsed = Number.isFinite(tokensUsed) ? Math.max(0, Math.round(tokensUsed)) : 0;

  const updateField = (partial: Partial<UserBudgetControls>) => {
    onChange(clampBudgetControls(mode, { ...controls, ...partial }));
  };

  const meterTone =
    meter.level === 'ceiling'
      ? {
          barClass: 'bg-status-critical',
          badgeClass: 'border-status-critical/40 bg-status-critical/10 text-status-critical',
          label: 'Budget ceiling reached',
          Icon: ShieldAlert,
          role: 'alert' as const,
        }
      : meter.level === 'warning'
        ? {
            barClass: 'bg-status-repaired',
            badgeClass: 'border-status-repaired/40 bg-status-repaired/10 text-status-repaired',
            label: 'Approaching ceiling',
            Icon: AlertTriangle,
            role: 'status' as const,
          }
        : {
            barClass: 'bg-status-verified',
            badgeClass: 'border-status-verified/40 bg-status-verified/10 text-status-verified',
            label: 'Within budget',
            Icon: CheckCircle2,
            role: 'status' as const,
          };

  const MeterIcon = meterTone.Icon;

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded border border-border-subtle bg-bg-elevated p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={headingId} className="m-0 flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
            <Gauge className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            Context Budgets &amp; Token Meter
          </h3>
          <p className="mt-0.5 text-[11px] text-ink-secondary">{MODE_LABELS[mode]}</p>
        </div>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-surface px-2 py-1 text-[10px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Reset to Mode Default
        </button>
      </div>

      {/* Live Token Consumption Meter */}
      <div className="space-y-1.5 rounded border border-border-subtle bg-bg-canvas p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-ink-primary">Token Consumption Meter</span>
          <span
            role={meterTone.role}
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meterTone.badgeClass}`}
          >
            <MeterIcon className="h-3 w-3" aria-hidden="true" />
            {meterTone.label}
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="Token consumption"
          aria-valuemin={0}
          aria-valuemax={controls.maxEvidenceTokens}
          aria-valuenow={Math.min(safeTokensUsed, controls.maxEvidenceTokens)}
          className="h-2 w-full overflow-hidden rounded border border-border-subtle bg-bg-surface"
        >
          <div
            className={`h-full transition-[width] duration-150 ${meterTone.barClass}`}
            style={{ width: `${meter.percent}%` }}
          />
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-ink-secondary">
          <span>
            {safeTokensUsed.toLocaleString()} / {controls.maxEvidenceTokens.toLocaleString()} tokens
            {stepsUsed !== undefined ? ` • ${stepsUsed}/${controls.maxSteps} steps` : ''}
          </span>
          <span className="font-semibold text-ink-primary">{meter.percent}%</span>
        </div>
      </div>

      {/* Numeric & Range Controls */}
      <div className="space-y-2.5 rounded border border-border-subtle bg-bg-canvas p-2.5">
        <SliderNumberField
          label="Max Steps"
          value={controls.maxSteps}
          min={bounds.maxSteps.min}
          max={bounds.maxSteps.max}
          step={1}
          onValueChange={(maxSteps) => updateField({ maxSteps })}
        />

        <SliderNumberField
          label="Max Lines/Read"
          unit="lines"
          value={controls.maxLinesPerRead}
          min={bounds.maxLinesPerRead.min}
          max={bounds.maxLinesPerRead.max}
          step={10}
          onValueChange={(maxLinesPerRead) => updateField({ maxLinesPerRead })}
        />

        <SliderNumberField
          label="Repo Map Cap"
          unit="tok"
          value={controls.repoMapMaxTokens}
          min={bounds.repoMapMaxTokens.min}
          max={bounds.repoMapMaxTokens.max}
          step={100}
          onValueChange={(repoMapMaxTokens) => updateField({ repoMapMaxTokens })}
        />

        <SliderNumberField
          label="Evidence Window"
          unit="tok"
          value={controls.maxEvidenceTokens}
          min={bounds.maxEvidenceTokens.min}
          max={bounds.maxEvidenceTokens.max}
          step={200}
          onValueChange={(maxEvidenceTokens) => updateField({ maxEvidenceTokens })}
        />
      </div>

      {/* Toggles */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label
          htmlFor={skeletonId}
          className="flex cursor-pointer items-center justify-between gap-2 rounded border border-border-subtle bg-bg-canvas px-2.5 py-2 text-[11px] text-ink-primary"
        >
          <span>
            <strong className="block font-medium">Skeleton-First</strong>
            <span className="text-[10px] text-ink-secondary">Signatures before slices</span>
          </span>
          <input
            id={skeletonId}
            type="checkbox"
            checked={controls.skeletonFirst}
            onChange={(event) => updateField({ skeletonFirst: event.target.checked })}
            className="h-3.5 w-3.5 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>

        <label
          htmlFor={strictVerifyId}
          className="flex cursor-pointer items-center justify-between gap-2 rounded border border-border-subtle bg-bg-canvas px-2.5 py-2 text-[11px] text-ink-primary"
        >
          <span>
            <strong className="block font-medium">Strict Verification</strong>
            <span className="text-[10px] text-ink-secondary">Verify every file:line</span>
          </span>
          <input
            id={strictVerifyId}
            type="checkbox"
            checked={controls.strictVerification}
            onChange={(event) => updateField({ strictVerification: event.target.checked })}
            className="h-3.5 w-3.5 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>
      </div>
    </section>
  );
}
