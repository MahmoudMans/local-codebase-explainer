import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Braces,
  ChevronDown,
  ChevronRight,
  Component,
  Database,
  GitBranch,
  Layers,
  ListTree,
  Radar,
  Route,
  Search,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import type { CodeSymbol, FindReferencesOutput } from '@/types';
import {
  SYMBOL_KIND_META,
  buildSymbolTree,
  countTreeSymbols,
  filterSymbolTree,
  formatLineRange,
  getComplexityTier,
  type SymbolTreeNode,
} from './outlineHelpers';

export interface SymbolOutlineProps {
  filePath: string;
  symbols: readonly CodeSymbol[];
  callerResults?: Record<string, FindReferencesOutput | undefined>;
  loadingCallersFor?: string | null;
  callerErrors?: Record<string, string | undefined>;
  onJumpToLine: (startLine: number, endLine: number) => void;
  onFindCallers?: (symbol: CodeSymbol) => void;
  onJumpToCaller?: (filePath: string, line: number) => void;
  onShowImpactRadius?: (filePath: string) => void;
  onClose?: () => void;
}

function SymbolKindIcon({ kind }: { kind: CodeSymbol['kind'] }) {
  const iconClass = 'h-3.5 w-3.5 shrink-0';
  switch (kind) {
    case 'class':
      return <Box className={iconClass} aria-hidden="true" />;
    case 'interface':
      return <Layers className={iconClass} aria-hidden="true" />;
    case 'type':
      return <Braces className={iconClass} aria-hidden="true" />;
    case 'enum':
      return <ListTree className={iconClass} aria-hidden="true" />;
    case 'struct':
      return <Database className={iconClass} aria-hidden="true" />;
    case 'component':
      return <Component className={iconClass} aria-hidden="true" />;
    case 'route':
      return <Route className={iconClass} aria-hidden="true" />;
    case 'table':
      return <Table2 className={iconClass} aria-hidden="true" />;
    case 'method':
    case 'function':
    default:
      return <Sparkles className={iconClass} aria-hidden="true" />;
  }
}

export function SymbolOutline({
  filePath,
  symbols,
  callerResults,
  loadingCallersFor = null,
  callerErrors,
  onJumpToLine,
  onFindCallers,
  onJumpToCaller,
  onShowImpactRadius,
  onClose,
}: SymbolOutlineProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedCallers, setExpandedCallers] = useState<Set<string>>(() => new Set());

  const tree = useMemo(() => buildSymbolTree(symbols), [symbols]);
  const filteredTree = useMemo(
    () => filterSymbolTree(tree, filterQuery),
    [tree, filterQuery],
  );
  const visibleCount = useMemo(() => countTreeSymbols(filteredTree), [filteredTree]);

  const handleToggleCallers = (symbol: CodeSymbol) => {
    setExpandedCallers((prev) => {
      const next = new Set(prev);
      if (next.has(symbol.id)) {
        next.delete(symbol.id);
      } else {
        next.add(symbol.id);
      }
      return next;
    });
    onFindCallers?.(symbol);
  };

  const renderNode = (node: SymbolTreeNode, depth: number) => {
    const { symbol, children } = node;
    const kindMeta = SYMBOL_KIND_META[symbol.kind];
    const ccTier = getComplexityTier(symbol.cyclomaticComplexity);
    const callersExpanded = expandedCallers.has(symbol.id);
    const callers = callerResults?.[symbol.id] ?? callerResults?.[symbol.name];
    const callerError = callerErrors?.[symbol.id] ?? callerErrors?.[symbol.name];
    const isLoadingCallers =
      loadingCallersFor === symbol.id || loadingCallersFor === symbol.name;

    const ccClassName =
      ccTier === 'critical'
        ? 'border-status-critical/50 bg-status-critical/10 text-status-critical'
        : ccTier === 'high'
          ? 'border-status-repaired/50 bg-status-repaired/10 text-status-repaired'
          : 'border-border-subtle bg-bg-elevated text-ink-secondary';

    return (
      <li
        key={symbol.id}
        data-testid={`outline-node-${symbol.id}`}
        className="flex flex-col gap-1"
      >
        <div
          className="group flex flex-col gap-1 rounded border border-transparent px-1.5 py-1 hover:border-border-subtle hover:bg-bg-elevated"
          style={{ paddingInlineStart: `${0.375 + depth * 0.75}rem` }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => onJumpToLine(symbol.startLine, symbol.endLine)}
              aria-label={`Jump to ${kindMeta.label.toLowerCase()} ${symbol.name} (${formatLineRange(symbol.startLine, symbol.endLine)})`}
              title={symbol.signature}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <span
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border-subtle bg-bg-canvas px-1 py-0.5 font-mono text-[10px] text-ink-secondary"
                title={kindMeta.label}
              >
                <SymbolKindIcon kind={symbol.kind} />
                <span className="uppercase">{kindMeta.badge}</span>
              </span>
              <span className="truncate font-mono text-[12px] font-medium text-ink-primary">
                {symbol.name}
              </span>
              {symbol.exported && (
                <span
                  className="shrink-0 rounded border border-status-verified/40 bg-status-verified/10 px-1 py-0.5 font-mono text-[9px] font-medium tracking-wide text-status-verified uppercase"
                  title="Exported symbol"
                >
                  exp
                </span>
              )}
            </button>
            <span className="shrink-0 font-mono text-[10px] text-ink-secondary tabular-nums">
              {formatLineRange(symbol.startLine, symbol.endLine)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-1.5 ps-0.5">
            <span
              data-testid={`cc-badge-${symbol.id}`}
              data-complexity-tier={ccTier}
              className={`inline-flex items-center gap-1 rounded border px-1 py-0.5 font-mono text-[10px] tabular-nums ${ccClassName}`}
              title={`Cyclomatic complexity: ${symbol.cyclomaticComplexity}`}
            >
              {ccTier !== 'normal' && (
                <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              )}
              <span>CC {symbol.cyclomaticComplexity}</span>
            </span>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => handleToggleCallers(symbol)}
                aria-label={`Find callers of ${symbol.name}`}
                aria-expanded={callersExpanded}
                title="Find all references and callers"
                className="inline-flex min-h-6 items-center gap-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary transition-colors hover:border-border-subtle hover:bg-bg-surface hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                {callersExpanded ? (
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                )}
                <GitBranch className="h-3 w-3" aria-hidden="true" />
                <span>Callers</span>
              </button>
              <button
                type="button"
                onClick={() => onShowImpactRadius?.(filePath)}
                aria-label={`Impact radius for ${symbol.name}`}
                title="Show files impacted by changes to this file"
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent bg-transparent px-1 py-0.5 text-[10px] font-medium text-ink-secondary transition-colors hover:border-border-subtle hover:bg-bg-surface hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              >
                <Radar className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          {callersExpanded && (
            <div
              className="mt-1 rounded border border-border-subtle bg-bg-canvas p-1.5 text-[11px]"
              aria-live="polite"
            >
              {isLoadingCallers ? (
                <p className="text-ink-secondary">Searching cross-file callers...</p>
              ) : callerError ? (
                <p className="text-status-critical">{callerError}</p>
              ) : !callers ? (
                <p className="text-ink-secondary">
                  {onFindCallers
                    ? 'No caller results loaded yet.'
                    : 'Caller lookup is unavailable in this view.'}
                </p>
              ) : callers.usages.length === 0 ? (
                <p className="text-ink-secondary">No cross-file callers found.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {callers.usages.map((usage, index) => {
                    const label = `${usage.filePath}:L${usage.line}`;
                    return (
                      <li key={`${usage.filePath}:${usage.line}:${index}`}>
                        <button
                          type="button"
                          onClick={() => onJumpToCaller?.(usage.filePath, usage.line)}
                          className="flex w-full flex-col gap-0.5 rounded border border-transparent px-1.5 py-1 text-left hover:border-border-subtle hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                        >
                          <span className="truncate font-mono text-[10px] font-medium text-accent tabular-nums">
                            {label}
                          </span>
                          <code className="truncate font-mono text-[10px] text-ink-secondary">
                            {usage.snippet.trim()}
                          </code>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        {children.length > 0 && (
          <ul className="ms-2 flex flex-col gap-1 border-s border-border-subtle">
            {children.map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <aside
      aria-label="Symbol outline"
      className="flex h-full min-h-0 flex-col border-s border-border-subtle bg-bg-surface text-ink-primary"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <ListTree className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold tracking-tight">Outline</h2>
          <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
            {filterQuery.trim() ? `${visibleCount}/${symbols.length}` : symbols.length}
          </span>
        </div>

        <div className="flex items-center gap-0.5">
          {onShowImpactRadius && (
            <button
              type="button"
              onClick={() => onShowImpactRadius(filePath)}
              aria-label={`Impact radius for ${filePath}`}
              title="Show files impacted by changes to this file"
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent bg-transparent px-1 text-[10px] font-medium text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <Radar className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close symbol outline"
              title="Close symbol outline"
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-transparent bg-transparent text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="border-b border-border-subtle px-2.5 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute start-2 h-3.5 w-3.5 text-ink-secondary"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder="Filter symbols..."
            aria-label="Filter symbols"
            className="w-full rounded border border-border-subtle bg-bg-canvas py-1 ps-7 pe-7 font-mono text-[11px] text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              aria-label="Clear symbol filter"
              className="absolute end-1 inline-flex h-5 w-5 items-center justify-center rounded text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {filteredTree.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-ink-secondary">
            {symbols.length === 0
              ? 'No indexed symbols in this file.'
              : 'No symbols match the current filter.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {filteredTree.map((node) => renderNode(node, 0))}
          </ul>
        )}
      </div>
    </aside>
  );
}
