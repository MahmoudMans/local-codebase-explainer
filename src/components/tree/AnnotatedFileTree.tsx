import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Pin,
  Search,
  X,
} from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import {
  buildFileTooltip,
  buildFileTreeData,
  filterAndBuildTree,
  getHeatmapBadge,
  getLanguageMeta,
  type TreeDerivedData,
  type TreeNode,
} from './treeUtils';
import type { AnnotatedFileTreeProps, HeatmapMode } from './types';

const HEATMAP_OPTIONS: readonly { id: HeatmapMode; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'complexity', label: 'Complexity' },
  { id: 'coupling', label: 'Coupling' },
  { id: 'findings', label: 'Findings' },
];

interface TreeRowProps {
  node: TreeNode;
  depth: number;
  expandedDirs: ReadonlySet<string>;
  forceExpand: boolean;
  onToggleDir: (dirPath: string) => void;
  selectedFilePath: string | null;
  highlightedPaths?: ReadonlySet<string>;
  onSelectFile: (path: string) => void;
  onPinScope?: (dirPath: string) => void;
  heatmapMode: HeatmapMode;
  data: TreeDerivedData;
}

function TreeRow({
  node,
  depth,
  expandedDirs,
  forceExpand,
  onToggleDir,
  selectedFilePath,
  highlightedPaths,
  onSelectFile,
  onPinScope,
  heatmapMode,
  data,
}: TreeRowProps) {
  const indentStyle = { paddingLeft: `${depth * 12 + 6}px` };

  if (node.kind === 'dir') {
    const isExpanded = forceExpand || expandedDirs.has(node.path);
    return (
      <li role="treeitem" aria-expanded={isExpanded} data-tree-path={node.path}>
        <div
          className="group flex h-7 items-center justify-between gap-1 pr-1.5 text-xs hover:bg-bg-elevated"
          style={indentStyle}
        >
          <button
            type="button"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.path}`}
            onClick={() => onToggleDir(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1 py-0.5 text-left text-ink-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            )}
            {isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            )}
            <span className="truncate font-medium">{node.name}</span>
            <span className="ml-1 shrink-0 font-mono text-[10px] text-ink-secondary tabular-nums">
              {node.fileCount}
            </span>
          </button>

          {onPinScope && (
            <button
              type="button"
              aria-label={`Pin folder ${node.path} as agent scope`}
              onClick={() => onPinScope(node.path)}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-secondary opacity-0 transition-opacity hover:bg-bg-surface hover:text-accent group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Pin className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {isExpanded && node.children.length > 0 && (
          <ul role="group">
            {node.children.map((child) => (
              <TreeRow
                key={child.kind === 'dir' ? `d:${child.path}` : `f:${child.path}`}
                node={child}
                depth={depth + 1}
                expandedDirs={expandedDirs}
                forceExpand={forceExpand}
                onToggleDir={onToggleDir}
                selectedFilePath={selectedFilePath}
                highlightedPaths={highlightedPaths}
                onSelectFile={onSelectFile}
                onPinScope={onPinScope}
                heatmapMode={heatmapMode}
                data={data}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }

  const { file } = node;
  const isSelected = file.path === selectedFilePath;
  const isHighlighted = highlightedPaths?.has(file.path) ?? false;
  const inRuntimeCycle = data.runtimeCyclePaths.has(file.path);
  const isHub = file.hubScore >= 0.6;
  const findingCount = data.findingsCountByPath.get(file.path) ?? 0;
  const langMeta = getLanguageMeta(file.language);
  const heatmapBadge = getHeatmapBadge(file, heatmapMode, data);
  const hubPillAlwaysVisible = heatmapMode === 'coupling';
  const findingsPillAlwaysVisible = heatmapMode === 'findings';
  const rowTooltip = buildFileTooltip(file, { inRuntimeCycle, isHub, findingCount });

  return (
    <li
      role="treeitem"
      aria-selected={isSelected}
      data-testid={`tree-file-${file.path}`}
      data-tree-path={file.path}
      className="relative"
    >
      <div
        title={rowTooltip}
        className={`group relative flex min-h-7 items-center justify-between gap-1.5 overflow-hidden pr-1.5 text-xs transition-colors ${
          isSelected
            ? 'bg-accent/15 text-ink-primary'
            : isHighlighted
              ? 'bg-status-repaired/10 text-ink-primary'
              : 'hover:bg-bg-elevated text-ink-primary'
        }`}
        style={indentStyle}
      >
        {/* Subtle accessible heatmap intensity bar underneath row */}
        {heatmapBadge && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 opacity-15 ${heatmapBadge.barClass}`}
            style={{ width: `${Math.max(6, heatmapBadge.intensityPercent)}%` }}
          />
        )}

        <button
          type="button"
          onClick={() => onSelectFile(file.path)}
          className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${langMeta.dotClass}`}
            title={file.language}
            aria-hidden="true"
          />
          <span
            className={`truncate font-mono text-[11px] ${isSelected ? 'font-semibold text-accent' : ''}`}
            title={file.path}
          >
            {node.name}
          </span>
        </button>

        {/* Right badges & metadata — calm 7px dots at rest; pills reveal on hover/focus or matching heatmap */}
        <div className="relative z-10 flex shrink-0 items-center gap-1">
          {isHighlighted && (
            <span className="inline-flex rounded border border-status-repaired/40 bg-status-repaired/15 px-1 font-mono text-[9px] font-semibold leading-4 text-status-repaired">
              BLAST
            </span>
          )}
          {inRuntimeCycle && (
            <>
              <span
                data-status-dot="cycle"
                title="Runtime circular import cycle"
                className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-cycle group-hover:hidden group-focus-within:hidden"
              >
                <span className="sr-only">Circular runtime import cycle</span>
              </span>
              <span className="hidden items-center rounded border border-status-cycle/40 bg-status-cycle/10 px-1 font-mono text-[9px] font-semibold leading-4 text-status-cycle group-hover:inline-flex group-focus-within:inline-flex">
                [cyc!]
              </span>
            </>
          )}
          {isHub && (
            <>
              {!hubPillAlwaysVisible && (
                <span
                  data-status-dot="hub"
                  title={`Hub module (score ${file.hubScore.toFixed(2)})`}
                  className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-repaired group-hover:hidden group-focus-within:hidden"
                >
                  <span className="sr-only">Hub module</span>
                </span>
              )}
              <span
                className={`items-center rounded border border-status-repaired/40 bg-status-repaired/10 px-1 font-mono text-[9px] font-semibold leading-4 text-status-repaired ${
                  hubPillAlwaysVisible
                    ? 'inline-flex'
                    : 'hidden group-hover:inline-flex group-focus-within:inline-flex'
                }`}
              >
                [HUB]
              </span>
            </>
          )}
          {findingCount > 0 && (
            <>
              {!findingsPillAlwaysVisible && (
                <span
                  data-status-dot="findings"
                  title={`${findingCount} pre-scan ${findingCount === 1 ? 'finding' : 'findings'}`}
                  className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-critical group-hover:hidden group-focus-within:hidden"
                >
                  <span className="sr-only">
                    {findingCount} pre-scan {findingCount === 1 ? 'finding' : 'findings'}
                  </span>
                </span>
              )}
              <span
                className={`items-center rounded border border-status-critical/40 bg-status-critical/10 px-1 font-mono text-[9px] font-semibold leading-4 text-status-critical tabular-nums ${
                  findingsPillAlwaysVisible
                    ? 'inline-flex'
                    : 'hidden group-hover:inline-flex group-focus-within:inline-flex'
                }`}
              >
                {findingCount}!
              </span>
            </>
          )}
          {heatmapBadge && (
            <span
              className={`inline-flex rounded border px-1 font-mono text-[9px] font-medium leading-4 tabular-nums ${heatmapBadge.badgeClass}`}
            >
              {heatmapBadge.label}
            </span>
          )}
          {heatmapMode === 'none' && (
            <span className="hidden font-mono text-[10px] text-ink-secondary tabular-nums @[240px]:group-hover:inline @[240px]:group-focus-within:inline">
              {file.lineCount}L·{file.symbolIds.length}s
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

export function AnnotatedFileTree({
  index,
  selectedFilePath,
  highlightedPaths,
  onSelectFile,
  onPinScope,
  defaultHeatmapMode = 'none',
  className = '',
}: AnnotatedFileTreeProps) {
  const [query, setQuery] = useState('');
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>(defaultHeatmapMode);
  const filterInputId = useId();
  const heatmapLabelId = useId();

  const data = useMemo(() => buildFileTreeData(index), [index]);

  const { nodes, matchedFileCount, allDirPaths } = useMemo(
    () => filterAndBuildTree(index, data, query),
    [index, data, query],
  );

  // Track explicitly collapsed directories so newly loaded repos default expanded.
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());

  const expandedDirs = useMemo(() => {
    const next = new Set<string>();
    for (const dir of allDirPaths) {
      if (!collapsedDirs.has(dir)) {
        next.add(dir);
      }
    }
    return next;
  }, [allDirPaths, collapsedDirs]);

  const handleToggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }

    const focusable = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'li[role="treeitem"] > div > button:first-of-type',
      ),
    );
    if (focusable.length === 0) {
      return;
    }

    const currentIndex = focusable.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex < 0) {
      return;
    }

    let nextIndex = currentIndex;
    if (event.key === 'ArrowDown') {
      nextIndex = Math.min(focusable.length - 1, currentIndex + 1);
    } else if (event.key === 'ArrowUp') {
      nextIndex = Math.max(0, currentIndex - 1);
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = focusable.length - 1;
    }

    event.preventDefault();
    focusable[nextIndex]?.focus();
  };

  const isFiltering = query.trim().length > 0;

  return (
    <div className={`@container flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg-surface text-ink-primary ${className}`}>
      {/* Filter & Heatmap Header */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-border-subtle p-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-ink-secondary"
            aria-hidden="true"
          />
          <input
            id={filterInputId}
            type="search"
            value={query}
            aria-label="Filter files or symbols"
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter path or symbol..."
            className="h-7 w-full rounded border border-border-subtle bg-bg-canvas pl-7 pr-7 text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setQuery('')}
              className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Heatmap Overlay Switcher */}
        <div className="flex flex-col gap-1">
          <div className="flex min-w-0 items-center justify-between gap-2 text-[10px] text-ink-secondary">
            <span id={heatmapLabelId} className="font-semibold tracking-wide uppercase">
              Heatmap
            </span>
            <span className="truncate font-mono tabular-nums">
              {matchedFileCount}/{index.totalFiles} files
            </span>
          </div>
          <div
            role="radiogroup"
            aria-labelledby={heatmapLabelId}
            className="grid grid-cols-2 gap-0.5 rounded border border-border-subtle bg-bg-canvas p-0.5 @[290px]:grid-cols-4"
          >
            {HEATMAP_OPTIONS.map((option) => {
              const checked = heatmapMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  title={option.label}
                  onClick={() => setHeatmapMode(option.id)}
                  className={`min-w-0 truncate rounded px-1 py-1 text-[10px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent ${
                    checked
                      ? 'bg-accent/15 text-accent border border-accent/40'
                      : 'border border-transparent text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tree container */}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {nodes.length > 0 ? (
          <ul role="tree" aria-label="Repository files" onKeyDown={handleTreeKeyDown}>
            {nodes.map((node) => (
              <TreeRow
                key={node.kind === 'dir' ? `d:${node.path}` : `f:${node.path}`}
                node={node}
                depth={0}
                expandedDirs={expandedDirs}
                forceExpand={isFiltering}
                onToggleDir={handleToggleDir}
                selectedFilePath={selectedFilePath}
                highlightedPaths={highlightedPaths}
                onSelectFile={onSelectFile}
                onPinScope={onPinScope}
                heatmapMode={heatmapMode}
                data={data}
              />
            ))}
          </ul>
        ) : (
          <p className="p-3 text-center text-xs text-ink-secondary">
            {isFiltering ? 'No files or symbols match your filter.' : 'No indexed files.'}
          </p>
        )}
      </div>
    </div>
  );
}
