import type { CodeSymbol } from '@/types';

export type ComplexityTier = 'normal' | 'high' | 'critical';

export interface SymbolTreeNode {
  symbol: CodeSymbol;
  children: SymbolTreeNode[];
}

export const SYMBOL_KIND_META: Record<
  CodeSymbol['kind'],
  { label: string; badge: string }
> = {
  function: { label: 'Function', badge: 'fn' },
  method: { label: 'Method', badge: 'm' },
  class: { label: 'Class', badge: 'cls' },
  interface: { label: 'Interface', badge: 'int' },
  type: { label: 'Type', badge: 'type' },
  enum: { label: 'Enum', badge: 'enum' },
  struct: { label: 'Struct', badge: 'str' },
  component: { label: 'Component', badge: 'cmp' },
  route: { label: 'Route', badge: 'rte' },
  table: { label: 'Table', badge: 'tbl' },
};

export function formatLineRange(startLine: number, endLine: number): string {
  return endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
}

export function getComplexityTier(cyclomaticComplexity: number): ComplexityTier {
  if (cyclomaticComplexity >= 15) {
    return 'critical';
  }
  if (cyclomaticComplexity >= 10) {
    return 'high';
  }
  return 'normal';
}

export function buildSymbolTree(symbols: readonly CodeSymbol[]): SymbolTreeNode[] {
  const nodeMap = new Map<string, SymbolTreeNode>();
  for (const symbol of symbols) {
    nodeMap.set(symbol.id, { symbol, children: [] });
  }

  const roots: SymbolTreeNode[] = [];
  for (const symbol of symbols) {
    const node = nodeMap.get(symbol.id);
    if (!node) {
      continue;
    }
    const parent =
      symbol.parentSymbolId && symbol.parentSymbolId !== symbol.id
        ? nodeMap.get(symbol.parentSymbolId)
        : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (nodes: SymbolTreeNode[]): void => {
    nodes.sort(
      (a, b) =>
        a.symbol.startLine - b.symbol.startLine ||
        a.symbol.endLine - b.symbol.endLine ||
        a.symbol.name.localeCompare(b.symbol.name),
    );
    for (const node of nodes) {
      sortNodes(node.children);
    }
  };

  sortNodes(roots);
  return roots;
}

export function filterSymbolTree(
  nodes: readonly SymbolTreeNode[],
  rawQuery: string,
): SymbolTreeNode[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [...nodes];
  }

  const filtered: SymbolTreeNode[] = [];
  for (const node of nodes) {
    const matchedChildren = filterSymbolTree(node.children, query);
    const matchesSelf =
      node.symbol.name.toLowerCase().includes(query) ||
      node.symbol.kind.toLowerCase().includes(query) ||
      node.symbol.signature.toLowerCase().includes(query);

    if (matchesSelf) {
      filtered.push({
        symbol: node.symbol,
        children: matchedChildren.length > 0 ? matchedChildren : node.children,
      });
    } else if (matchedChildren.length > 0) {
      filtered.push({
        symbol: node.symbol,
        children: matchedChildren,
      });
    }
  }
  return filtered;
}

export function countTreeSymbols(nodes: readonly SymbolTreeNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1 + countTreeSymbols(node.children);
  }
  return total;
}
