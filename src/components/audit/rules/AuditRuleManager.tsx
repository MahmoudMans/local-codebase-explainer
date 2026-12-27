import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bug,
  Info,
  Network,
  Plus,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { pushToast } from '@/components/toast';
import {
  BUILT_IN_PRE_SCAN_RULES,
  validateCustomRuleRegex,
  type AuditRuleConfig,
  type BuiltInPreScanRuleMeta,
  type CustomRegexRule,
} from '@/engine/audit/prescan';
import type { PreScanFinding } from '@/types';

export interface AuditRuleManagerProps {
  config: AuditRuleConfig;
  onConfigChange: (nextConfig: AuditRuleConfig) => void;
  onResetDefaults?: () => void;
  findingCountsByRule?: Record<string, number>;
}

const CATEGORY_ORDER: readonly PreScanFinding['category'][] = [
  'security',
  'bug',
  'architecture',
  'performance',
];

const CATEGORY_META: Record<
  PreScanFinding['category'],
  { label: string; icon: typeof ShieldAlert }
> = {
  security: { label: 'Security', icon: ShieldAlert },
  bug: { label: 'Bug', icon: Bug },
  architecture: { label: 'Architecture', icon: Network },
  performance: { label: 'Performance', icon: SlidersHorizontal },
};

const SEVERITY_BADGE_CLASSES: Record<PreScanFinding['severity'], string> = {
  critical: 'border-status-critical/60 bg-status-critical/15 text-status-critical',
  high: 'border-status-critical/50 bg-status-critical/10 text-status-critical',
  medium: 'border-status-repaired/50 bg-status-repaired/10 text-status-repaired',
  low: 'border-border-subtle bg-bg-elevated text-status-unverified',
  info: 'border-border-subtle bg-bg-canvas text-ink-secondary',
};

function SeverityBadge({ severity }: { severity: PreScanFinding['severity'] }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${SEVERITY_BADGE_CLASSES[severity]}`}
    >
      {severity === 'critical' || severity === 'high' ? (
        <AlertCircle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      ) : severity === 'medium' ? (
        <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      ) : (
        <Info className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      )}
      <span>{severity}</span>
    </span>
  );
}

function ToggleSwitch({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        checked
          ? 'border-accent bg-accent/25'
          : 'border-border-subtle bg-bg-canvas'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-4 bg-accent' : 'translate-x-0.5 bg-ink-secondary'
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function createCustomRuleId(existing: readonly CustomRegexRule[]): string {
  const used = new Set(existing.map((r) => r.id));
  let idx = existing.length + 1;
  while (used.has(`CUST-${String(idx).padStart(3, '0')}`)) {
    idx += 1;
  }
  return `CUST-${String(idx).padStart(3, '0')}`;
}

function parsePositiveThreshold(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

export function AuditRuleManager({
  config,
  onConfigChange,
  onResetDefaults,
  findingCountsByRule,
}: AuditRuleManagerProps) {
  const [ccDraft, setCcDraft] = useState(String(config.thresholds.maxCyclomaticComplexity));
  const [locDraft, setLocDraft] = useState(String(config.thresholds.godFileLoc));
  const [exportsDraft, setExportsDraft] = useState(String(config.thresholds.godFileExports));

  const [ruleName, setRuleName] = useState('');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleFlags, setRuleFlags] = useState('i');
  const [ruleCategory, setRuleCategory] = useState<PreScanFinding['category']>('security');
  const [ruleSeverity, setRuleSeverity] = useState<PreScanFinding['severity']>('medium');
  const [ruleMessage, setRuleMessage] = useState('');

  useEffect(() => {
    setCcDraft(String(config.thresholds.maxCyclomaticComplexity));
  }, [config.thresholds.maxCyclomaticComplexity]);

  useEffect(() => {
    setLocDraft(String(config.thresholds.godFileLoc));
  }, [config.thresholds.godFileLoc]);

  useEffect(() => {
    setExportsDraft(String(config.thresholds.godFileExports));
  }, [config.thresholds.godFileExports]);

  const rulesByCategory = useMemo(() => {
    const grouped = new Map<PreScanFinding['category'], BuiltInPreScanRuleMeta[]>();
    for (const category of CATEGORY_ORDER) {
      grouped.set(category, []);
    }
    for (const rule of BUILT_IN_PRE_SCAN_RULES) {
      const list = grouped.get(rule.category);
      if (list) {
        list.push(rule);
      }
    }
    return grouped;
  }, []);

  const enabledBuiltInCount = useMemo(
    () =>
      BUILT_IN_PRE_SCAN_RULES.filter((rule) => config.enabledRules[rule.ruleId] !== false).length,
    [config.enabledRules],
  );

  const liveRegexValidation = useMemo(() => {
    if (rulePattern.length === 0) {
      return null;
    }
    return validateCustomRuleRegex(rulePattern, ruleFlags);
  }, [rulePattern, ruleFlags]);

  const canSubmitCustomRule =
    ruleName.trim().length > 0 &&
    rulePattern.length > 0 &&
    liveRegexValidation?.valid === true;

  const handleToggleBuiltIn = (ruleId: string) => {
    const current = config.enabledRules[ruleId] !== false;
    onConfigChange({
      ...config,
      enabledRules: {
        ...config.enabledRules,
        [ruleId]: !current,
      },
    });
  };

  const handleThresholdInput = (
    key: keyof AuditRuleConfig['thresholds'],
    raw: string,
    setDraft: (value: string) => void,
  ) => {
    setDraft(raw);
    const parsed = parsePositiveThreshold(raw);
    if (parsed !== null) {
      onConfigChange({
        ...config,
        thresholds: {
          ...config.thresholds,
          [key]: parsed,
        },
      });
    }
  };

  const handleAddCustomRule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateCustomRuleRegex(rulePattern, ruleFlags);
    if (!validation.valid || ruleName.trim().length === 0) {
      return;
    }
    const nextRule: CustomRegexRule = {
      id: createCustomRuleId(config.customRules),
      name: ruleName.trim(),
      pattern: rulePattern,
      ...(validation.normalizedFlags.length > 0 ? { flags: validation.normalizedFlags } : {}),
      category: ruleCategory,
      severity: ruleSeverity,
      message: ruleMessage.trim() || ruleName.trim(),
      enabled: true,
    };
    onConfigChange({
      ...config,
      customRules: [...config.customRules, nextRule],
    });
    pushToast({
      title: 'Custom audit rule saved',
      description: nextRule.name,
      tone: 'success',
    });
    setRuleName('');
    setRulePattern('');
    setRuleMessage('');
  };

  const handleToggleCustomRule = (ruleId: string) => {
    onConfigChange({
      ...config,
      customRules: config.customRules.map((rule) =>
        rule.id === ruleId ? { ...rule, enabled: !rule.enabled } : rule,
      ),
    });
  };

  const handleDeleteCustomRule = (ruleId: string) => {
    onConfigChange({
      ...config,
      customRules: config.customRules.filter((rule) => rule.id !== ruleId),
    });
  };

  return (
    <section
      aria-label="Custom Audit Rule Manager"
      className="@container flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold tracking-tight">Audit Rules</h2>
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums">
            {enabledBuiltInCount}/{BUILT_IN_PRE_SCAN_RULES.length} built-in
          </span>
          {config.customRules.length > 0 && (
            <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[11px] text-accent tabular-nums">
              +{config.customRules.length} custom
            </span>
          )}
        </div>

        {onResetDefaults && (
          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 py-1 text-xs font-medium text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="flex flex-col gap-4">
          {/* Threshold controls */}
          <div className="rounded border border-border-subtle bg-bg-canvas p-2.5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
              Thresholds
            </h3>
            <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                <span>Max Cyclomatic Complexity</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={ccDraft}
                  onChange={(e) =>
                    handleThresholdInput('maxCyclomaticComplexity', e.target.value, setCcDraft)
                  }
                  className="rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-xs text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                <span>God-File LOC</span>
                <input
                  type="number"
                  min={1}
                  step={10}
                  value={locDraft}
                  onChange={(e) => handleThresholdInput('godFileLoc', e.target.value, setLocDraft)}
                  className="rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-xs text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                <span>God-File Exports</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={exportsDraft}
                  onChange={(e) =>
                    handleThresholdInput('godFileExports', e.target.value, setExportsDraft)
                  }
                  className="rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-xs text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                />
              </label>
            </div>
          </div>

          {/* Built-in rules grouped by category */}
          {CATEGORY_ORDER.map((category) => {
            const rules = rulesByCategory.get(category) ?? [];
            if (rules.length === 0) {
              return null;
            }
            const meta = CATEGORY_META[category];
            const CategoryIcon = meta.icon;
            return (
              <div key={category} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 border-b border-border-subtle pb-1">
                  <CategoryIcon className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                    {meta.label}
                  </h3>
                  <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                    ({rules.length})
                  </span>
                </div>

                <ul className="flex flex-col gap-1.5">
                  {rules.map((rule) => {
                    const enabled = config.enabledRules[rule.ruleId] !== false;
                    const hitCount = findingCountsByRule?.[rule.ruleId] ?? 0;
                    return (
                      <li
                        key={rule.ruleId}
                        className={`flex flex-col gap-1 rounded border p-2 transition-colors ${
                          enabled
                            ? 'border-border-subtle bg-bg-canvas'
                            : 'border-border-subtle/60 bg-bg-surface opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-accent tabular-nums">
                              {rule.ruleId}
                            </span>
                            <span className="truncate text-xs font-medium text-ink-primary">
                              {rule.name}
                            </span>
                            <SeverityBadge severity={rule.defaultSeverity} />
                            <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                              {rule.engine}
                            </span>
                            {findingCountsByRule && (
                              <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
                                {hitCount} {hitCount === 1 ? 'hit' : 'hits'}
                              </span>
                            )}
                          </div>
                          <ToggleSwitch
                            checked={enabled}
                            label={`Toggle ${rule.ruleId}`}
                            onToggle={() => handleToggleBuiltIn(rule.ruleId)}
                          />
                        </div>
                        <p className="text-[11px] leading-snug text-ink-secondary">
                          {rule.description}
                        </p>
                        <p className="text-[10px] leading-snug text-status-unverified">
                          Suppresses: {rule.suppressionCue}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}

          {/* Custom Local Regex Rules */}
          <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                Custom Local Regex Rules
              </h3>
              <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                {config.customRules.length} saved
              </span>
            </div>

            <form
              onSubmit={handleAddCustomRule}
              className="flex flex-col gap-2 rounded border border-border-subtle bg-bg-canvas p-2.5"
            >
              <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                  <span>Rule Name</span>
                  <input
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Disallow console.log"
                    className="rounded border border-border-subtle bg-bg-surface px-2 py-1 text-xs text-ink-primary placeholder:text-ink-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                  <span>Regex Pattern</span>
                  <input
                    type="text"
                    value={rulePattern}
                    onChange={(e) => setRulePattern(e.target.value)}
                    placeholder="e.g. console\.log\("
                    className="rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-xs text-ink-primary placeholder:text-ink-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                  />
                </label>
              </div>

              {liveRegexValidation && !liveRegexValidation.valid && (
                <p
                  role="alert"
                  className="flex items-start gap-1.5 rounded border border-status-critical/50 bg-status-critical/10 px-2 py-1.5 text-[11px] text-status-critical"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{liveRegexValidation.error}</span>
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                  <span>Flags</span>
                  <input
                    type="text"
                    value={ruleFlags}
                    onChange={(e) => setRuleFlags(e.target.value)}
                    placeholder="i"
                    className="rounded border border-border-subtle bg-bg-surface px-2 py-1 font-mono text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                  <span>Category</span>
                  <select
                    value={ruleCategory}
                    onChange={(e) => setRuleCategory(e.target.value as PreScanFinding['category'])}
                    className="rounded border border-border-subtle bg-bg-surface px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                  >
                    <option value="security">Security</option>
                    <option value="bug">Bug</option>
                    <option value="architecture">Architecture</option>
                    <option value="performance">Performance</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                  <span>Severity</span>
                  <select
                    value={ruleSeverity}
                    onChange={(e) => setRuleSeverity(e.target.value as PreScanFinding['severity'])}
                    className="rounded border border-border-subtle bg-bg-surface px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                    <option value="info">Info</option>
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs text-ink-secondary">
                <span>Finding Message</span>
                <input
                  type="text"
                  value={ruleMessage}
                  onChange={(e) => setRuleMessage(e.target.value)}
                  placeholder="Explain why this pattern should be reviewed"
                  className="rounded border border-border-subtle bg-bg-surface px-2 py-1 text-xs text-ink-primary placeholder:text-ink-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
                />
              </label>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-ink-secondary">
                  Validated with ReDoS guardrails; saved locally in IndexedDB.
                </span>
                <button
                  type="submit"
                  disabled={!canSubmitCustomRule}
                  className="inline-flex items-center gap-1 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Rule</span>
                </button>
              </div>
            </form>

            {config.customRules.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {config.customRules.map((rule) => (
                  <li
                    key={rule.id}
                    data-testid={`custom-rule-${rule.id}`}
                    className={`flex flex-col gap-1 rounded border p-2 ${
                      rule.enabled
                        ? 'border-border-subtle bg-bg-canvas'
                        : 'border-border-subtle/60 bg-bg-surface opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-accent">
                          {rule.id}
                        </span>
                        <span className="truncate text-xs font-medium text-ink-primary">
                          {rule.name}
                        </span>
                        <SeverityBadge severity={rule.severity} />
                        <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                          {rule.category}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <ToggleSwitch
                          checked={rule.enabled}
                          label={`Toggle custom rule ${rule.name}`}
                          onToggle={() => handleToggleCustomRule(rule.id)}
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomRule(rule.id)}
                          aria-label={`Delete custom rule ${rule.name}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-subtle bg-bg-surface text-ink-secondary hover:border-status-critical/50 hover:text-status-critical focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <code className="truncate rounded border border-border-subtle/70 bg-bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                      /{rule.pattern}/{rule.flags ?? ''}
                    </code>
                    <p className="text-[11px] text-ink-secondary">{rule.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
