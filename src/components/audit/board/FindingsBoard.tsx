import { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  EyeOff,
  FileSearch,
  Info,
  MessageSquarePlus,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import type { PreScanFinding, RepoIndex } from '@/types';
import type { AuditReportFilters } from '@/engine/export';
import {
  buildFindingTriageKey,
  type AuditTriageProgress,
  type LocalTriageDecision,
  type LocalTriageEntry,
  type TriageFindingMetadata,
} from '@/engine/audit/triage';
import { ReadOnlyPatchViewer } from './ReadOnlyPatchViewer';

export interface FindingsBoardProps {
  index: RepoIndex;
  findings: readonly PreScanFinding[];
  triageEntries?: readonly LocalTriageEntry[];
  triageMetadata?: Record<string, TriageFindingMetadata>;
  isTriaging?: boolean;
  triageProgress?: AuditTriageProgress | null;
  canRunTriage?: boolean;
  onRunTriage?: () => void;
  onStopTriage?: () => void;
  onSaveTriage?: (
    finding: PreScanFinding,
    decision: LocalTriageDecision,
    note?: string,
  ) => void | Promise<void>;
  onJumpToLocation?: (filePath: string, startLine: number, endLine: number) => void;
  initialFilters?: AuditReportFilters;
  onFiltersChange?: (filters: AuditReportFilters) => void;
}

export interface ExecutiveHealthSummary {
  headline: string;
  recommendedFile: {
    filePath: string;
    fanIn: number;
    activeFindingsCount: number;
    inRuntimeCycle: boolean;
    startLine: number;
    endLine: number;
    reasonText: string;
  } | null;
  runtimeCycleCount: number;
  typeOnlyCycleCount: number;
  activeFindingCount: number;
  highSecurityCount: number;
  bugCount: number;
  architectureCount: number;
  performanceCount: number;
  isAllClear: boolean;
}

const SEVERITY_ORDER: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const SEVERITY_BADGE_STYLE: Record<PreScanFinding['severity'], string> = {
  critical: 'border-status-critical/50 bg-status-critical/15 text-status-critical',
  high: 'border-status-critical/35 bg-status-critical/10 text-status-critical',
  medium: 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired',
  low: 'border-border-subtle bg-bg-elevated text-ink-secondary',
  info: 'border-border-subtle bg-bg-surface text-ink-secondary',
};

function isSuppressedFinding(finding: PreScanFinding): boolean {
  return finding.triageStatus === 'false_positive' || finding.userState === 'dismissed';
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

function joinClauses(clauses: readonly string[]): string {
  if (clauses.length === 0) return '';
  if (clauses.length === 1) return clauses[0]!;
  if (clauses.length === 2) return `${clauses[0]} and ${clauses[1]}`;
  return `${clauses.slice(0, -1).join(', ')}, and ${clauses[clauses.length - 1]}`;
}

// eslint-disable-next-line react-refresh/only-export-components
export function buildExecutiveHealthSummary(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
): ExecutiveHealthSummary {
  const runtimeCycles = index.circularCycles.filter((cycle) => cycle.runtimeCycle);
  const typeOnlyCycles = index.circularCycles.filter((cycle) => !cycle.runtimeCycle);
  const activeFindings = findings.filter((finding) => !isSuppressedFinding(finding));

  let highSecurityCount = 0;
  let bugCount = 0;
  let architectureCount = 0;
  let performanceCount = 0;

  const activeByFile = new Map<string, PreScanFinding[]>();
  for (const finding of activeFindings) {
    if (
      finding.category === 'security' &&
      (finding.severity === 'critical' || finding.severity === 'high')
    ) {
      highSecurityCount += 1;
    } else if (finding.category === 'bug') {
      bugCount += 1;
    } else if (finding.category === 'architecture') {
      architectureCount += 1;
    } else if (finding.category === 'performance') {
      performanceCount += 1;
    }
    const existing = activeByFile.get(finding.filePath);
    if (existing) {
      existing.push(finding);
    } else {
      activeByFile.set(finding.filePath, [finding]);
    }
  }

  const runtimeCyclePaths = new Set<string>();
  for (const cycle of runtimeCycles) {
    for (const filePath of cycle.paths) {
      runtimeCyclePaths.add(filePath);
    }
  }

  const totalFiles = index.totalFiles || Object.keys(index.files).length;
  const filesLabel = `${totalFiles} ${pluralize(totalFiles, 'file')}`;
  const isAllClear = runtimeCycles.length === 0 && activeFindings.length === 0;

  let headline: string;
  if (isAllClear) {
    headline =
      typeOnlyCycles.length > 0
        ? `No runtime circular cycles or active findings detected across ${filesLabel} (${typeOnlyCycles.length} type-only ${pluralize(typeOnlyCycles.length, 'cycle')} excluded from runtime risk).`
        : `All clear: no runtime circular cycles or active findings detected across ${filesLabel}.`;
  } else {
    const clauses: string[] = [];
    if (runtimeCycles.length > 0) {
      clauses.push(
        `${runtimeCycles.length} runtime circular ${pluralize(runtimeCycles.length, 'cycle')}`,
      );
    }
    if (highSecurityCount > 0) {
      clauses.push(
        `${highSecurityCount} high-priority security ${pluralize(highSecurityCount, 'finding')}`,
      );
    }
    if (bugCount > 0) {
      clauses.push(`${bugCount} bug ${pluralize(bugCount, 'finding')}`);
    }
    if (architectureCount > 0) {
      clauses.push(
        `${architectureCount} architecture ${pluralize(architectureCount, 'issue')}`,
      );
    }
    if (performanceCount > 0) {
      clauses.push(
        `${performanceCount} performance ${pluralize(performanceCount, 'issue')}`,
      );
    }
    if (clauses.length === 0 && activeFindings.length > 0) {
      clauses.push(
        `${activeFindings.length} active ${pluralize(activeFindings.length, 'finding')}`,
      );
    }
    const base = `${joinClauses(clauses)} detected across ${filesLabel}.`;
    headline =
      typeOnlyCycles.length > 0
        ? `${base} (${typeOnlyCycles.length} type-only ${pluralize(typeOnlyCycles.length, 'cycle')} excluded from runtime risk.)`
        : base;
  }

  let recommendedFile: ExecutiveHealthSummary['recommendedFile'] = null;
  if (activeByFile.size > 0) {
    const sorted = [...activeByFile.entries()].sort(([pathA, listA], [pathB, listB]) => {
      const fileA = index.files[pathA];
      const fileB = index.files[pathB];
      const fanInDiff = (fileB?.fanIn ?? 0) - (fileA?.fanIn ?? 0);
      if (fanInDiff !== 0) return fanInDiff;
      const countDiff = listB.length - listA.length;
      if (countDiff !== 0) return countDiff;
      const cycleDiff =
        Number(runtimeCyclePaths.has(pathB)) - Number(runtimeCyclePaths.has(pathA));
      if (cycleDiff !== 0) return cycleDiff;
      const hubDiff = (fileB?.hubScore ?? 0) - (fileA?.hubScore ?? 0);
      if (hubDiff !== 0) return hubDiff;
      return pathA.localeCompare(pathB);
    });
    const topEntry = sorted[0];
    if (topEntry) {
      const [filePath, fileFindings] = topEntry;
      const fileMeta = index.files[filePath];
      const fanIn = fileMeta?.fanIn ?? 0;
      const inRuntimeCycle = runtimeCyclePaths.has(filePath);
      const topFinding = [...fileFindings].sort(
        (a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] || a.startLine - b.startLine,
      )[0];
      const reasons: string[] = [];
      if (fanIn > 0) {
        reasons.push(`${fanIn} ${pluralize(fanIn, 'caller')}`);
      }
      reasons.push(`${fileFindings.length} active ${pluralize(fileFindings.length, 'finding')}`);
      if (inRuntimeCycle) {
        reasons.push('in runtime cycle');
      }
      recommendedFile = {
        filePath,
        fanIn,
        activeFindingsCount: fileFindings.length,
        inRuntimeCycle,
        startLine: topFinding?.startLine ?? 1,
        endLine: topFinding?.endLine ?? topFinding?.startLine ?? 1,
        reasonText: `highest impact: ${reasons.join(', ')}`,
      };
    }
  } else if (runtimeCyclePaths.size > 0) {
    const sortedCyclePaths = [...runtimeCyclePaths].sort((pathA, pathB) => {
      const fileA = index.files[pathA];
      const fileB = index.files[pathB];
      const fanInDiff = (fileB?.fanIn ?? 0) - (fileA?.fanIn ?? 0);
      if (fanInDiff !== 0) return fanInDiff;
      const hubDiff = (fileB?.hubScore ?? 0) - (fileA?.hubScore ?? 0);
      if (hubDiff !== 0) return hubDiff;
      return pathA.localeCompare(pathB);
    });
    const topCyclePath = sortedCyclePaths[0];
    if (topCyclePath) {
      const fileMeta = index.files[topCyclePath];
      const fanIn = fileMeta?.fanIn ?? 0;
      const reasons: string[] = [];
      if (fanIn > 0) {
        reasons.push(`${fanIn} ${pluralize(fanIn, 'caller')}`);
      }
      reasons.push('in runtime cycle');
      recommendedFile = {
        filePath: topCyclePath,
        fanIn,
        activeFindingsCount: 0,
        inRuntimeCycle: true,
        startLine: 1,
        endLine: 1,
        reasonText: `highest impact: ${reasons.join(', ')}`,
      };
    }
  }

  return {
    headline,
    recommendedFile,
    runtimeCycleCount: runtimeCycles.length,
    typeOnlyCycleCount: typeOnlyCycles.length,
    activeFindingCount: activeFindings.length,
    highSecurityCount,
    bugCount,
    architectureCount,
    performanceCount,
    isAllClear,
  };
}

function getSeverityAccentBorder(finding: PreScanFinding): string {
  if (isSuppressedFinding(finding)) return 'border-l-status-unverified';
  if (finding.severity === 'critical' || finding.severity === 'high') {
    return 'border-l-status-critical';
  }
  if (finding.severity === 'medium') return 'border-l-status-repaired';
  return 'border-l-border-subtle';
}

function getVerificationBadge(
  finding: PreScanFinding,
  savedEntry?: LocalTriageEntry,
): {
  label: string;
  className: string;
  Icon: typeof CheckCircle2;
} {
  if (isSuppressedFinding(finding)) {
    return {
      label: 'Suppressed (False Positive)',
      className: 'border-status-unverified/40 bg-status-unverified/10 text-status-unverified',
      Icon: EyeOff,
    };
  }
  switch (finding.triageStatus) {
    case 'confirmed':
      if (finding.llmExplanation) {
        return {
          label: 'LLM-Confirmed',
          className: 'border-status-verified/45 bg-status-verified/10 text-status-verified',
          Icon: CheckCircle2,
        };
      }
      if (savedEntry?.decision === 'confirmed') {
        return {
          label: 'User-Confirmed',
          className: 'border-status-verified/45 bg-status-verified/10 text-status-verified',
          Icon: CheckCircle2,
        };
      }
      return {
        label: 'Confirmed',
        className: 'border-status-verified/45 bg-status-verified/10 text-status-verified',
        Icon: CheckCircle2,
      };
    case 'needs_review':
      return {
        label: 'Needs Review',
        className: 'border-status-repaired/45 bg-status-repaired/10 text-status-repaired',
        Icon: AlertTriangle,
      };
    case 'pending':
    default:
      return {
        label: 'Deterministic Pre-Scan',
        className: 'border-border-subtle bg-bg-elevated text-ink-secondary',
        Icon: FileSearch,
      };
  }
}

function formatLineRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

export function FindingsBoard({
  index,
  findings,
  triageEntries = [],
  triageMetadata,
  isTriaging = false,
  triageProgress = null,
  canRunTriage = true,
  onRunTriage,
  onStopTriage,
  onSaveTriage,
  onJumpToLocation,
  initialFilters,
  onFiltersChange,
}: FindingsBoardProps) {
  const severityId = useId();
  const categoryId = useId();
  const languageId = useId();
  const statusId = useId();
  const dirId = useId();

  const [severityFilter, setSeverityFilter] = useState<string>(
    () => initialFilters?.severities?.[0] ?? 'all',
  );
  const [categoryFilter, setCategoryFilter] = useState<string>(
    () => initialFilters?.categories?.[0] ?? 'all',
  );
  const [languageFilter, setLanguageFilter] = useState<string>(
    () => initialFilters?.languages?.[0] ?? 'all',
  );
  const [statusFilter, setStatusFilter] = useState<string>(
    () => initialFilters?.triageStatuses?.[0] ?? 'all',
  );
  const [directoryPrefix, setDirectoryPrefix] = useState<string>(
    () => initialFilters?.directoryPrefix ?? '',
  );
  const [showSuppressed, setShowSuppressed] = useState<boolean>(
    () =>
      initialFilters?.includeDismissed === true &&
      initialFilters?.triageStatuses?.[0] !== 'false_positive',
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [openNoteIds, setOpenNoteIds] = useState<Set<string>>(() => new Set());
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!onFiltersChange) return;
    const nextFilters: AuditReportFilters = {
      includeDismissed: showSuppressed || statusFilter === 'false_positive',
      ...(severityFilter !== 'all'
        ? { severities: [severityFilter as PreScanFinding['severity']] }
        : {}),
      ...(categoryFilter !== 'all'
        ? { categories: [categoryFilter as PreScanFinding['category']] }
        : {}),
      ...(languageFilter !== 'all' ? { languages: [languageFilter] } : {}),
      ...(statusFilter !== 'all'
        ? { triageStatuses: [statusFilter as PreScanFinding['triageStatus']] }
        : {}),
      ...(directoryPrefix.trim() ? { directoryPrefix: directoryPrefix.trim() } : {}),
    };
    onFiltersChange(nextFilters);
  }, [
    categoryFilter,
    directoryPrefix,
    languageFilter,
    onFiltersChange,
    severityFilter,
    showSuppressed,
    statusFilter,
  ]);

  const availableLanguages = useMemo(() => {
    const langs = new Set<string>();
    for (const file of Object.values(index.files)) {
      if (file.language) {
        langs.add(file.language);
      }
    }
    return [...langs].sort();
  }, [index.files]);

  const entryByKey = useMemo(() => {
    const map = new Map<string, LocalTriageEntry>();
    for (const entry of triageEntries) {
      map.set(entry.key, entry);
    }
    return map;
  }, [triageEntries]);

  const executiveSummary = useMemo(
    () => buildExecutiveHealthSummary(index, findings),
    [index, findings],
  );

  const counts = useMemo(() => {
    let critical = 0;
    let high = 0;
    let medium = 0;
    let low = 0;
    let confirmed = 0;
    let suppressed = 0;

    for (const finding of findings) {
      if (isSuppressedFinding(finding)) {
        suppressed += 1;
        continue;
      }
      if (finding.triageStatus === 'confirmed') {
        confirmed += 1;
      }
      if (finding.severity === 'critical') critical += 1;
      else if (finding.severity === 'high') high += 1;
      else if (finding.severity === 'medium') medium += 1;
      else if (finding.severity === 'low') low += 1;
    }

    return { critical, high, medium, low, confirmed, suppressed };
  }, [findings]);

  const filteredFindings = useMemo(() => {
    const normalizedPrefix = directoryPrefix.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    return [...findings]
      .filter((finding) => {
        const suppressed = isSuppressedFinding(finding);
        if (suppressed && !showSuppressed && statusFilter !== 'false_positive') {
          return false;
        }
        if (severityFilter !== 'all' && finding.severity !== severityFilter) {
          return false;
        }
        if (categoryFilter !== 'all' && finding.category !== categoryFilter) {
          return false;
        }
        if (statusFilter !== 'all' && finding.triageStatus !== statusFilter) {
          return false;
        }
        if (languageFilter !== 'all') {
          const lang = index.files[finding.filePath]?.language ?? '';
          if (lang !== languageFilter) {
            return false;
          }
        }
        if (normalizedPrefix && !finding.filePath.startsWith(normalizedPrefix)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const sevDiff = SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
        if (sevDiff !== 0) return sevDiff;
        const pathDiff = a.filePath.localeCompare(b.filePath);
        if (pathDiff !== 0) return pathDiff;
        return a.startLine - b.startLine;
      });
  }, [
    categoryFilter,
    directoryPrefix,
    findings,
    index.files,
    languageFilter,
    severityFilter,
    showSuppressed,
    statusFilter,
  ]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleNoteEditor = (id: string) => {
    setOpenNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const progressTotal = Math.max(1, triageProgress?.total ?? 1);
  const progressDone = Math.min(triageProgress?.completed ?? 0, progressTotal);
  const progressPct = Math.round((progressDone / progressTotal) * 100);

  return (
    <div className="@container flex h-full flex-col gap-3 overflow-y-auto bg-bg-canvas p-3 text-ink-primary">
      {/* Header + Stage 2–3 Triage controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle bg-bg-surface px-3 py-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
            Audit Findings Board
          </h2>
          <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary tabular-nums">
            {filteredFindings.length}/{findings.length}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isTriaging ? (
            <button
              type="button"
              onClick={onStopTriage}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-status-critical/50 bg-status-critical/10 px-2.5 py-1 text-xs font-medium text-status-critical hover:bg-status-critical/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <Square className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canRunTriage || findings.length === 0 || !onRunTriage}
              onClick={onRunTriage}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-accent/50 bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Run Stage 2–3 LLM Triage</span>
            </button>
          )}
        </div>
      </div>

      {/* Live triage progress */}
      {isTriaging && triageProgress && (
        <div className="rounded border border-border-subtle bg-bg-surface px-3 py-2">
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-ink-secondary">
            <span className="truncate">{triageProgress.message}</span>
            <span className="font-mono tabular-nums">
              {triageProgress.completed}/{triageProgress.total} ({progressPct}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="LLM triage progress"
            aria-valuemin={0}
            aria-valuemax={triageProgress.total}
            aria-valuenow={triageProgress.completed}
            className="h-1.5 w-full overflow-hidden rounded bg-bg-elevated"
          >
            <div
              className="h-full bg-accent transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Deterministic 2-line Executive Health Summary */}
      <section
        aria-label="Executive codebase health summary"
        data-testid="executive-health-summary"
        className="flex items-start gap-2.5 rounded-md border border-border-subtle border-t-accent/40 bg-bg-elevated px-3 py-2.5 text-xs text-ink-primary"
        style={{ boxShadow: 'var(--ce-specular)' }}
      >
        {executiveSummary.isAllClear ? (
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-status-verified"
            aria-hidden="true"
          />
        ) : (
          <Sparkles
            className="mt-0.5 h-4 w-4 shrink-0 text-accent"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium leading-5 text-ink-primary">
            {executiveSummary.headline}
          </p>
          {executiveSummary.recommendedFile ? (
            <p className="flex flex-wrap items-center gap-1 leading-5 text-ink-secondary">
              <span>Start with</span>
              {onJumpToLocation ? (
                <button
                  type="button"
                  onClick={() =>
                    onJumpToLocation(
                      executiveSummary.recommendedFile!.filePath,
                      executiveSummary.recommendedFile!.startLine,
                      executiveSummary.recommendedFile!.endLine,
                    )
                  }
                  className="cursor-pointer rounded border border-border-subtle bg-bg-surface px-1.5 py-px font-mono text-[11px] font-medium text-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                >
                  {executiveSummary.recommendedFile.filePath}
                </button>
              ) : (
                <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-px font-mono text-[11px] font-medium text-ink-primary">
                  {executiveSummary.recommendedFile.filePath}
                </span>
              )}
              <span>({executiveSummary.recommendedFile.reasonText}).</span>
            </p>
          ) : (
            <p className="leading-5 text-ink-secondary">
              No immediate hotspots require remediation — explore the Reading Playlist to inspect key entry points.
            </p>
          )}
        </div>
      </section>

      {/* Summary count strip */}
      <section
        aria-label="Findings summary"
        className="grid grid-cols-2 gap-1.5 @sm:grid-cols-3 @lg:grid-cols-6"
      >
        <div className="flex items-center justify-between rounded border border-status-critical/40 bg-status-critical/10 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-status-critical">Critical</span>
          <span className="font-mono text-xs font-semibold text-status-critical tabular-nums">
            {counts.critical}
          </span>
        </div>
        <div className="flex items-center justify-between rounded border border-status-critical/25 bg-bg-surface px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-ink-secondary">High</span>
          <span className="font-mono text-xs font-semibold text-status-critical tabular-nums">
            {counts.high}
          </span>
        </div>
        <div className="flex items-center justify-between rounded border border-status-repaired/40 bg-status-repaired/10 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-status-repaired">Medium</span>
          <span className="font-mono text-xs font-semibold text-status-repaired tabular-nums">
            {counts.medium}
          </span>
        </div>
        <div className="flex items-center justify-between rounded border border-border-subtle bg-bg-surface px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-ink-secondary">Low</span>
          <span className="font-mono text-xs font-semibold text-ink-primary tabular-nums">
            {counts.low}
          </span>
        </div>
        <div className="flex items-center justify-between rounded border border-status-verified/40 bg-status-verified/10 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-status-verified">Confirmed</span>
          <span className="font-mono text-xs font-semibold text-status-verified tabular-nums">
            {counts.confirmed}
          </span>
        </div>
        <div className="flex items-center justify-between rounded border border-status-unverified/40 bg-status-unverified/10 px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-status-unverified">Suppressed</span>
          <span className="font-mono text-xs font-semibold text-status-unverified tabular-nums">
            {counts.suppressed}
          </span>
        </div>
      </section>

      {/* Filter toolbar */}
      <div className="grid grid-cols-1 gap-2 rounded border border-border-subtle bg-bg-surface p-2.5 @md:grid-cols-3 @3xl:grid-cols-6">
        <div className="flex flex-col gap-1">
          <label htmlFor={severityId} className="text-[10px] font-medium uppercase text-ink-secondary">
            Severity
          </label>
          <select
            id={severityId}
            value={severityFilter}
            onChange={(event) => setSeverityFilter(event.target.value)}
            className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="info">Info</option>
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={categoryId} className="text-[10px] font-medium uppercase text-ink-secondary">
            Category
          </label>
          <select
            id={categoryId}
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="all">All categories</option>
            <option value="security">Security</option>
            <option value="bug">Bug</option>
            <option value="performance">Performance</option>
            <option value="architecture">Architecture</option>
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={languageId} className="text-[10px] font-medium uppercase text-ink-secondary">
            Language
          </label>
          <select
            id={languageId}
            value={languageFilter}
            onChange={(event) => setLanguageFilter(event.target.value)}
            className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="all">All languages</option>
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={statusId} className="text-[10px] font-medium uppercase text-ink-secondary">
            Status
          </label>
          <select
            id={statusId}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="all">All statuses</option>
            <option value="pending">Deterministic Pre-Scan</option>
            <option value="confirmed">LLM-Confirmed</option>
            <option value="needs_review">Needs Review</option>
            <option value="false_positive">Suppressed (False Positive)</option>
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={dirId} className="text-[10px] font-medium uppercase text-ink-secondary">
            Directory prefix
          </label>
          <input
            id={dirId}
            type="text"
            placeholder="e.g. src/db"
            value={directoryPrefix}
            onChange={(event) => setDirectoryPrefix(event.target.value)}
            className="rounded border border-border-subtle bg-bg-canvas px-2 py-1 font-mono text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>

        <label className="flex cursor-pointer items-end gap-2 pb-1 text-xs text-ink-secondary">
          <input
            type="checkbox"
            checked={showSuppressed}
            onChange={(event) => setShowSuppressed(event.target.checked)}
            className="h-3.5 w-3.5 rounded border-border-subtle accent-accent focus-visible:outline-2 focus-visible:outline-accent"
          />
          <span>Show suppressed</span>
        </label>
      </div>

      {/* Findings list */}
      {filteredFindings.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded border border-border-subtle bg-bg-surface px-4 py-8 text-center text-xs text-ink-secondary">
          <Info className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
          <span>No findings match the current filters.</span>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {filteredFindings.map((finding) => {
            const expanded = expandedIds.has(finding.id);
            const isNoteOpen = openNoteIds.has(finding.id);
            const noteEditorId = `${statusId}-note-${finding.id}`;
            const stableKey = buildFindingTriageKey(finding, index);
            const savedEntry = entryByKey.get(stableKey);
            const badge = getVerificationBadge(finding, savedEntry);
            const BadgeIcon = badge.Icon;
            const meta = triageMetadata?.[finding.id];
            const draftNote = noteDrafts[finding.id] ?? savedEntry?.note ?? '';
            const savedNoteText = savedEntry?.note?.trim() ?? '';
            const hasNote = Boolean(draftNote.trim() || savedNoteText);
            const isStage1Verified =
              finding.triageStatus === 'pending' && !isSuppressedFinding(finding);
            const lineLabel = `${finding.filePath}:${formatLineRange(finding.startLine, finding.endLine)}`;

            return (
              <li
                key={finding.id}
                className={`overflow-hidden rounded border border-border-subtle border-l-[3px] bg-bg-surface ${getSeverityAccentBorder(finding)}`}
              >
                <div className="flex flex-col gap-1.5 px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggleExpanded(finding.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                      )}
                      <span
                        className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${SEVERITY_BADGE_STYLE[finding.severity]}`}
                      >
                        {finding.severity}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-medium text-ink-secondary">
                        {finding.ruleId}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-primary">
                        {finding.message}
                      </span>
                    </button>

                    <button
                      type="button"
                      title={lineLabel}
                      onClick={() =>
                        onJumpToLocation?.(finding.filePath, finding.startLine, finding.endLine)
                      }
                      className="max-w-[44%] shrink-0 cursor-pointer truncate rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-accent tabular-nums hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      {lineLabel}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pl-5">
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}
                    >
                      <BadgeIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{badge.label}</span>
                    </span>

                    {isStage1Verified && (
                      <span
                        title="Line range and snippet verified deterministically against the parsed AST"
                        className="inline-flex items-center gap-1 rounded border border-status-verified/40 bg-status-verified/10 px-1.5 py-0.5 text-[10px] font-medium text-status-verified"
                      >
                        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Verified from AST</span>
                      </span>
                    )}
                  </div>
                </div>

                {expanded && (
                  <div className="flex flex-col gap-3 border-t border-border-subtle bg-bg-canvas p-3">
                    {/* Snippet */}
                    <div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                        Code Snippet
                      </div>
                      <pre className="overflow-x-auto rounded border border-border-subtle bg-bg-surface p-2 font-mono text-[11px] leading-5 text-ink-primary">
                        <code>{finding.snippet}</code>
                      </pre>
                    </div>

                    {/* LLM Rationale */}
                    {finding.llmExplanation && (
                      <div className="rounded border border-border-subtle bg-bg-surface p-2.5">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                            LLM Triage Rationale
                          </span>
                          {meta && (
                            <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                              Confidence {Math.round(meta.confidence * 100)}% · Verified{' '}
                              {meta.groundingVerified} · Unverified {meta.groundingUnverified}
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-5 text-ink-primary">
                          {finding.llmExplanation}
                        </p>
                      </div>
                    )}

                    {/* Read-Only Patch Preview */}
                    {finding.suggestedPatchDiff && (
                      <ReadOnlyPatchViewer
                        diff={finding.suggestedPatchDiff}
                        title={`Suggested fix for ${finding.ruleId}`}
                      />
                    )}

                    {/* Local Triage Controls */}
                    <div className="flex flex-col gap-2 rounded border border-border-subtle bg-bg-surface p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">
                          Local Triage Decision (Saved in IndexedDB)
                        </span>
                        {savedEntry && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-secondary">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            <span>Saved: {savedEntry.decision}</span>
                          </span>
                        )}
                      </div>

                      {savedNoteText && (
                        <blockquote className="rounded border-l-2 border-accent bg-bg-elevated px-2.5 py-1.5 text-xs leading-5 text-ink-primary">
                          {savedNoteText}
                        </blockquote>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void onSaveTriage?.(
                                finding,
                                'confirmed',
                                draftNote.trim() || undefined,
                              );
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-verified/45 bg-status-verified/10 px-2 py-1 text-[11px] font-medium text-status-verified hover:bg-status-verified/20 focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            <span>Confirmed</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              void onSaveTriage?.(
                                finding,
                                'false_positive',
                                draftNote.trim() || undefined,
                              );
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-unverified/45 bg-status-unverified/10 px-2 py-1 text-[11px] font-medium text-status-unverified hover:bg-status-unverified/20 focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <EyeOff className="h-3 w-3" aria-hidden="true" />
                            <span>False Positive</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              void onSaveTriage?.(
                                finding,
                                'deferred',
                                draftNote.trim() || undefined,
                              );
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-repaired/45 bg-status-repaired/10 px-2 py-1 text-[11px] font-medium text-status-repaired hover:bg-status-repaired/20 focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <AlertOctagon className="h-3 w-3" aria-hidden="true" />
                            <span>Deferred</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              void onSaveTriage?.(
                                finding,
                                'reviewed',
                                draftNote.trim() || undefined,
                              );
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <span>Reviewed</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          aria-expanded={isNoteOpen}
                          aria-controls={isNoteOpen ? noteEditorId : undefined}
                          onClick={() => toggleNoteEditor(finding.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <MessageSquarePlus className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{hasNote ? 'Edit note' : 'Add note'}</span>
                        </button>
                      </div>

                      {isNoteOpen && (
                        <textarea
                          id={noteEditorId}
                          aria-label="Triage note"
                          rows={2}
                          placeholder="Optional local rationale (e.g., validated upstream or tracked in sprint)..."
                          value={draftNote}
                          onChange={(event) =>
                            setNoteDrafts((prev) => ({
                              ...prev,
                              [finding.id]: event.target.value,
                            }))
                          }
                          className="w-full resize-y rounded border border-border-subtle bg-bg-canvas px-2 py-1.5 text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent"
                        />
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
