import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  GitBranch,
  Search,
  X,
} from 'lucide-react';
import type { RepoIndex } from '@/types';

export interface HotspotMatrixProps {
  index: RepoIndex;
  selectedFilePath?: string | null;
  highlightedPaths?: ReadonlySet<string>;
  onSelectFile: (filePath: string) => void;
}

type SortKey =
  | 'path'
  | 'lineCount'
  | 'fanIn'
  | 'fanOut'
  | 'hubScore'
  | 'maxFunctionComplexity'
  | 'cycleRank'
  | 'findings';

type SortDirection = 'ascending' | 'descending';

interface HotspotRow {
  path: string;
  baseName: string;
  dirPath: string;
  language: string;
  isEntryPoint: boolean;
  isTestFile: boolean;
  lineCount: number;
  fanIn: number;
  fanOut: number;
  hubScore: number;
  maxFunctionComplexity: number;
  inRuntimeCycle: boolean;
  inTypeCycle: boolean;
  cycleRank: number;
  findings: number;
  isHighRisk: boolean;
}

const COLUMNS: ReadonlyArray<{
  key: SortKey;
  label: string;
  ariaLabel: string;
  title: string;
  widthClass: string;
  align: 'left' | 'right';
}> = [
  { key: 'path', label: 'File', ariaLabel: 'File', title: 'File path', widthClass: '', align: 'left' },
  { key: 'lineCount', label: 'LOC', ariaLabel: 'LOC', title: 'Lines of code', widthClass: 'w-[56px]', align: 'right' },
  { key: 'fanIn', label: 'In', ariaLabel: 'fanIn', title: 'fanIn (incoming imports)', widthClass: 'w-[48px]', align: 'right' },
  { key: 'fanOut', label: 'Out', ariaLabel: 'fanOut', title: 'fanOut (outgoing imports)', widthClass: 'w-[52px]', align: 'right' },
  { key: 'hubScore', label: 'Hub', ariaLabel: 'hubScore', title: 'hubScore (centrality)', widthClass: 'w-[74px]', align: 'right' },
  { key: 'maxFunctionComplexity', label: 'CC', ariaLabel: 'CC', title: 'Max function cyclomatic complexity', widthClass: 'w-[48px]', align: 'right' },
  { key: 'cycleRank', label: 'Cycle', ariaLabel: 'In Cycle', title: 'In Cycle (runtime or type-only)', widthClass: 'w-[78px]', align: 'left' },
  { key: 'findings', label: 'Issues', ariaLabel: 'Findings', title: 'Pre-scan findings count', widthClass: 'w-[64px]', align: 'right' },
];

function splitPath(filePath: string): { baseName: string; dirPath: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { baseName: filePath, dirPath: '' };
  return { baseName: filePath.slice(idx + 1), dirPath: filePath.slice(0, idx) };
}

function SortIcon({
  active,
  direction,
}: {
  active: boolean;
  direction: SortDirection;
}) {
  if (!active) {
    return <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" aria-hidden="true" />;
  }
  return direction === 'ascending' ? (
    <ArrowUp className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
  ) : (
    <ArrowDown className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
  );
}

/**
 * High-density sortable coupling & hotspot audit table exposing LOC, fanIn,
 * fanOut, hubScore, cyclomatic complexity, cycle membership, and findings.
 */
export function HotspotMatrix({
  index,
  selectedFilePath = null,
  highlightedPaths,
  onSelectFile,
}: HotspotMatrixProps) {
  const [sortKey, setSortKey] = useState<SortKey>('hubScore');
  const [sortDir, setSortDir] = useState<SortDirection>('descending');
  const [query, setQuery] = useState('');
  const [inCycleOnly, setInCycleOnly] = useState(false);
  const [highRiskOnly, setHighRiskOnly] = useState(false);

  const rows = useMemo<HotspotRow[]>(() => {
    const runtimeCycleSet = new Set<string>();
    const typeCycleSet = new Set<string>();
    for (const cycle of index.circularCycles) {
      const target = cycle.runtimeCycle ? runtimeCycleSet : typeCycleSet;
      for (const p of cycle.paths) {
        target.add(p);
      }
    }

    const findingCounts = new Map<string, number>();
    for (const finding of index.preScanFindings) {
      findingCounts.set(finding.filePath, (findingCounts.get(finding.filePath) ?? 0) + 1);
    }

    return Object.values(index.files).map((file) => {
      const { baseName, dirPath } = splitPath(file.path);
      const inRuntimeCycle = runtimeCycleSet.has(file.path);
      const inTypeCycle = typeCycleSet.has(file.path);
      const cycleRank = inRuntimeCycle ? 2 : inTypeCycle ? 1 : 0;
      const findings = findingCounts.get(file.path) ?? 0;
      const isHighRisk =
        file.maxFunctionComplexity >= 15 || file.hubScore >= 0.6 || findings > 0;

      return {
        path: file.path,
        baseName,
        dirPath,
        language: file.language,
        isEntryPoint: file.isEntryPoint,
        isTestFile: file.isTestFile,
        lineCount: file.lineCount,
        fanIn: file.fanIn,
        fanOut: file.fanOut,
        hubScore: file.hubScore,
        maxFunctionComplexity: file.maxFunctionComplexity,
        inRuntimeCycle,
        inTypeCycle,
        cycleRank,
        findings,
        isHighRisk,
      };
    });
  }, [index]);

  const filteredAndSortedRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (normalizedQuery && !row.path.toLowerCase().includes(normalizedQuery)) {
        return false;
      }
      if (inCycleOnly && row.cycleRank === 0) {
        return false;
      }
      if (highRiskOnly && !row.isHighRisk) {
        return false;
      }
      return true;
    });

    const factor = sortDir === 'ascending' ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'path') {
        cmp = a.path.localeCompare(b.path);
      } else {
        cmp = a[sortKey] - b[sortKey];
      }
      if (cmp !== 0) return cmp * factor;
      if (b.hubScore !== a.hubScore) return b.hubScore - a.hubScore;
      if (b.findings !== a.findings) return b.findings - a.findings;
      return a.path.localeCompare(b.path);
    });

    return filtered;
  }, [rows, query, inCycleOnly, highRiskOnly, sortKey, sortDir]);

  const handleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === 'ascending' ? 'descending' : 'ascending'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'path' ? 'ascending' : 'descending');
    }
  };

  const resetFilters = () => {
    setQuery('');
    setInCycleOnly(false);
    setHighRiskOnly(false);
  };

  const hasFilters = query.trim().length > 0 || inCycleOnly || highRiskOnly;

  return (
    <section
      aria-label="Coupling and hotspot matrix"
      className="@container flex h-full min-h-0 flex-col bg-bg-surface text-ink-primary"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-secondary"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter file paths..."
              aria-label="Filter files"
              className="h-7 w-48 rounded border border-border-subtle bg-bg-canvas pl-7 pr-6 text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent @lg:w-64"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear path filter"
                className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            aria-pressed={inCycleOnly}
            onClick={() => setInCycleOnly((prev) => !prev)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              inCycleOnly
                ? 'border-status-cycle/60 bg-status-cycle/15 text-status-cycle'
                : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
            }`}
          >
            <GitBranch className="h-3 w-3" aria-hidden="true" />
            In Cycle Only
          </button>

          <button
            type="button"
            aria-pressed={highRiskOnly}
            onClick={() => setHighRiskOnly((prev) => !prev)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              highRiskOnly
                ? 'border-status-critical/60 bg-status-critical/15 text-status-critical'
                : 'border-border-subtle bg-bg-canvas text-ink-secondary hover:bg-bg-elevated hover:text-ink-primary'
            }`}
          >
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            High Risk Only
          </button>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-7 rounded px-2 text-xs text-ink-secondary underline-offset-2 hover:text-ink-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Reset
            </button>
          )}
        </div>

        <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
          Showing {filteredAndSortedRows.length} of {rows.length} files
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-auto">
        {filteredAndSortedRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-xs text-ink-secondary">
            <p>No files match the current hotspot filters.</p>
            <button
              type="button"
              onClick={resetFilters}
              className="rounded border border-border-subtle bg-bg-elevated px-2.5 py-1 text-xs font-medium text-ink-primary hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <table className="w-full min-w-[580px] table-fixed border-collapse text-left text-xs">
            <colgroup>
              {COLUMNS.map((col) => (
                <col key={col.key} className={col.widthClass || undefined} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-10 border-b border-border-subtle bg-bg-elevated text-[11px] font-medium text-ink-secondary">
              <tr>
                {COLUMNS.map((col) => {
                  const isActive = sortKey === col.key;
                  const ariaSort = isActive ? sortDir : 'none';
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={ariaSort}
                      aria-label={col.ariaLabel}
                      title={col.title}
                      className={`whitespace-nowrap px-2 py-1.5 ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label={col.ariaLabel}
                        title={col.title}
                        onClick={() => handleSort(col.key)}
                        className={`inline-flex items-center gap-0.5 rounded py-0.5 transition-colors hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent ${
                          col.align === 'right' ? 'ml-auto flex-row-reverse' : ''
                        } ${isActive ? 'text-ink-primary' : ''}`}
                      >
                        <span>{col.label}</span>
                        <SortIcon active={isActive} direction={sortDir} />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle/70">
              {filteredAndSortedRows.map((row) => {
                const isSelected = selectedFilePath === row.path;
                const isHighlighted = highlightedPaths?.has(row.path) === true;
                const hubPercent = Math.round(Math.min(1, Math.max(0, row.hubScore)) * 100);
                const ccClass =
                  row.maxFunctionComplexity >= 15
                    ? 'border-status-critical/50 bg-status-critical/10 text-status-critical'
                    : row.maxFunctionComplexity >= 10
                      ? 'border-status-repaired/50 bg-status-repaired/10 text-status-repaired'
                      : 'border-border-subtle/60 bg-bg-canvas text-ink-secondary';

                return (
                  <tr
                    key={row.path}
                    className={`transition-colors hover:bg-bg-elevated/80 ${
                      isSelected
                        ? 'bg-accent/10'
                        : isHighlighted
                          ? 'bg-status-repaired/10'
                          : ''
                    }`}
                  >
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectFile(row.path)}
                        aria-label={row.path}
                        title={row.path}
                        className="flex w-full min-w-0 items-center gap-1.5 rounded text-left focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        {isHighlighted && (
                          <span
                            className="h-3.5 w-0.5 shrink-0 rounded bg-status-repaired"
                            aria-hidden="true"
                          />
                        )}
                        <span className="min-w-0 truncate font-mono font-medium text-ink-primary">
                          {row.baseName}
                        </span>
                        {row.dirPath && (
                          <span className="hidden min-w-0 truncate font-mono text-[10px] text-ink-secondary @xl:inline">
                            {row.dirPath}
                          </span>
                        )}
                        {row.isEntryPoint && (
                          <span className="shrink-0 rounded border border-accent/40 bg-accent/10 px-1 py-px text-[10px] font-medium text-accent">
                            entry
                          </span>
                        )}
                        {row.isTestFile && (
                          <span className="shrink-0 rounded border border-border-subtle bg-bg-elevated px-1 py-px text-[10px] text-ink-secondary">
                            test
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-ink-secondary tabular-nums">
                      {row.lineCount}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-ink-primary tabular-nums">
                      {row.fanIn}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-ink-secondary tabular-nums">
                      {row.fanOut}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                      <div className="inline-flex items-center justify-end gap-1">
                        <span
                          className="hidden h-1.5 w-6 overflow-hidden rounded-full bg-bg-canvas @xl:inline-flex"
                          aria-hidden="true"
                        >
                          <span
                            className={
                              row.hubScore >= 0.6
                                ? 'h-full bg-status-critical'
                                : row.hubScore >= 0.35
                                  ? 'h-full bg-status-repaired'
                                  : 'h-full bg-accent'
                            }
                            style={{ width: `${hubPercent}%` }}
                          />
                        </span>
                        <span
                          className={
                            row.hubScore >= 0.6
                              ? 'font-medium text-status-critical'
                              : 'text-ink-primary'
                          }
                        >
                          {row.hubScore.toFixed(2)}
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                      <span
                        className={`inline-flex min-w-[1.75rem] items-center justify-center rounded border px-1 py-px text-[11px] font-medium ${ccClass}`}
                      >
                        {row.maxFunctionComplexity}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {row.inRuntimeCycle ? (
                        <span className="inline-flex items-center gap-0.5 rounded border border-status-cycle/50 bg-status-cycle/10 px-1 py-px text-[10px] font-medium text-status-cycle">
                          <GitBranch className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                          Runtime
                        </span>
                      ) : row.inTypeCycle ? (
                        <span className="inline-flex items-center gap-0.5 rounded border border-border-subtle bg-bg-elevated px-1 py-px text-[10px] text-ink-secondary">
                          Type
                        </span>
                      ) : (
                        <span className="text-ink-secondary">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                      {row.findings > 0 ? (
                        <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded border border-status-critical/50 bg-status-critical/10 px-1 py-px text-[11px] font-medium text-status-critical">
                          {row.findings}
                        </span>
                      ) : (
                        <span className="text-ink-secondary">0</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
