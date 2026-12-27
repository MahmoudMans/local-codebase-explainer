import { useId } from 'react';
import { GitFork, Zap } from 'lucide-react';
import { RAM_TIER_RECOMMENDATIONS, type OllamaInstalledModel } from '@/engine/llm';
import {
  createDualModelConfigFromTier,
  type DualModelRoutingConfig,
  type RamTier,
} from '@/engine/llm/webllm';

export interface DualModelRoutingPanelProps {
  config: DualModelRoutingConfig;
  defaultModel: string;
  installedModels: readonly OllamaInstalledModel[];
  onChange: (next: DualModelRoutingConfig) => void;
}

interface SelectOption {
  value: string;
  label: string;
}

function buildModelOptions(
  installedModels: readonly OllamaInstalledModel[],
  assignedModels: readonly string[],
): SelectOption[] {
  const seen = new Set<string>();
  const options: SelectOption[] = [];

  for (const model of installedModels) {
    if (seen.has(model.name)) {
      continue;
    }
    seen.add(model.name);
    options.push({
      value: model.name,
      label: model.parameterSize ? `${model.name} (${model.parameterSize})` : model.name,
    });
  }

  for (const modelName of assignedModels) {
    const trimmed = modelName.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    options.push({
      value: trimmed,
      label: `${trimmed} (not installed)`,
    });
  }

  return options;
}

export function DualModelRoutingPanel({
  config,
  defaultModel,
  installedModels,
  onChange,
}: DualModelRoutingPanelProps) {
  const headingId = useId();
  const toggleId = useId();
  const plannerSelectId = useId();
  const synthesizerSelectId = useId();

  const options = buildModelOptions(installedModels, [
    config.plannerModel,
    config.synthesizerModel,
    defaultModel,
  ]);

  const handleApplyTier = (tier: RamTier) => {
    onChange(createDualModelConfigFromTier(tier));
  };

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 rounded border border-border-subtle bg-bg-elevated p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={headingId} className="m-0 flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
            <GitFork className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            Dual-Model Routing (Mode A — Ollama)
          </h3>
          <p className="mt-0.5 text-[11px] text-ink-secondary">
            Route fast planning and audit triage to a small model, and reserve larger weights for
            synthesis and patch previews.
          </p>
        </div>
      </div>

      {/* Enable Toggle */}
      <label
        htmlFor={toggleId}
        className="flex cursor-pointer items-center justify-between gap-2 rounded border border-border-subtle bg-bg-canvas px-2.5 py-2 text-[11px] font-medium text-ink-primary"
      >
        <span className="flex items-center gap-1.5">
          <Zap className="h-3.5 w-3.5 text-status-repaired" aria-hidden="true" />
          Enable Dual-Model Routing
        </span>
        <input
          id={toggleId}
          type="checkbox"
          checked={config.enabled}
          onChange={(event) => onChange({ ...config, enabled: event.target.checked })}
          className="h-3.5 w-3.5 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
        />
      </label>

      {/* 1-Click RAM-Tier Presets */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-medium text-ink-secondary">
          1-Click RAM-Tier Presets
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {RAM_TIER_RECOMMENDATIONS.map((preset) => {
            const isActive =
              config.enabled &&
              config.plannerModel === preset.fastPlannerModel &&
              config.synthesizerModel === preset.primaryModel;
            return (
              <button
                key={preset.tier}
                type="button"
                onClick={() => handleApplyTier(preset.tier)}
                aria-pressed={isActive}
                className={`cursor-pointer rounded border px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                  isActive
                    ? 'border-accent bg-accent/15 text-ink-primary'
                    : 'border-border-subtle bg-bg-canvas text-ink-primary hover:border-accent/60'
                }`}
              >
                <div className="font-mono text-[11px] font-semibold tabular-nums">
                  {preset.tier}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-ink-secondary">
                  {preset.fastPlannerModel.split(':')[1] ?? preset.fastPlannerModel} /{' '}
                  {preset.primaryModel.split(':')[1] ?? preset.primaryModel}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Role Model Dropdowns */}
      <div className="grid grid-cols-1 gap-2.5">
        <div className="space-y-1">
          <label
            htmlFor={plannerSelectId}
            className="block text-[11px] font-medium text-ink-primary"
          >
            Fast Planner / Triage (3B)
          </label>
          <select
            id={plannerSelectId}
            value={config.plannerModel}
            disabled={!config.enabled}
            onChange={(event) => onChange({ ...config, plannerModel: event.target.value })}
            className="w-full rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 font-mono text-[11px] text-ink-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={synthesizerSelectId}
            className="block text-[11px] font-medium text-ink-primary"
          >
            Primary Synthesis / Patch (7B–14B)
          </label>
          <select
            id={synthesizerSelectId}
            value={config.synthesizerModel}
            disabled={!config.enabled}
            onChange={(event) => onChange({ ...config, synthesizerModel: event.target.value })}
            className="w-full rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 font-mono text-[11px] text-ink-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Active Routing Summary */}
      <p className="m-0 rounded border border-border-subtle bg-bg-canvas px-2.5 py-1.5 font-mono text-[10px] text-ink-secondary">
        {config.enabled
          ? `Active: planner/triage → ${config.plannerModel} • synthesis/patch → ${config.synthesizerModel}`
          : `Disabled: all roles use ${defaultModel}`}
      </p>
    </section>
  );
}
