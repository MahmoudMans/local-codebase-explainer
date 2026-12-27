import type { DependencyEdge } from '@/types';

export interface ReverseBlastRadiusResult {
  direct: string[];
  transitive: Array<{ path: string; hop: number }>;
  totalImpacted: number;
}

export interface ForwardDependenciesOptions {
  depth?: number;
  includeTypeOnly?: boolean;
}

export interface ForwardDependenciesResult {
  nodes: string[];
  edges: DependencyEdge[];
}

/**
 * Reverse BFS (`toPath -> fromPath`) computing shortest-hop direct (hop 1)
 * and transitive (hop 2..maxDepth) impacted callers for Blast-Radius lookup.
 */
export function computeReverseBlastRadius(
  targetPath: string,
  edges: DependencyEdge[],
  maxDepth = 5,
): ReverseBlastRadiusResult {
  if (maxDepth <= 0) {
    return { direct: [], transitive: [], totalImpacted: 0 };
  }

  const reverseAdjSets = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.fromPath === edge.toPath) continue;
    let importers = reverseAdjSets.get(edge.toPath);
    if (!importers) {
      importers = new Set();
      reverseAdjSets.set(edge.toPath, importers);
    }
    importers.add(edge.fromPath);
  }

  const reverseAdj = new Map<string, string[]>();
  for (const [toPath, importers] of reverseAdjSets) {
    reverseAdj.set(toPath, Array.from(importers).sort());
  }

  const visited = new Set<string>([targetPath]);
  const queue: Array<{ path: string; hop: number }> = [{ path: targetPath, hop: 0 }];
  const direct: string[] = [];
  const transitive: Array<{ path: string; hop: number }> = [];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (!current || current.hop >= maxDepth) continue;

    const nextHop = current.hop + 1;
    const callers = reverseAdj.get(current.path) ?? [];
    for (const caller of callers) {
      if (visited.has(caller)) continue;
      visited.add(caller);

      if (nextHop === 1) {
        direct.push(caller);
      } else {
        transitive.push({ path: caller, hop: nextHop });
      }
      queue.push({ path: caller, hop: nextHop });
    }
  }

  direct.sort();
  transitive.sort((a, b) => {
    if (a.hop !== b.hop) return a.hop - b.hop;
    return a.path.localeCompare(b.path);
  });

  return {
    direct,
    transitive,
    totalImpacted: direct.length + transitive.length,
  };
}

/**
 * Forward BFS (`fromPath -> toPath`) returning reachable nodes and traversed
 * edges up to `depth`, optionally excluding `isTypeOnly` edges.
 */
export function computeForwardDependencies(
  targetPath: string,
  edges: DependencyEdge[],
  options: ForwardDependenciesOptions = {},
): ForwardDependenciesResult {
  const depth = options.depth ?? 3;
  const includeTypeOnly = options.includeTypeOnly ?? true;

  if (depth <= 0) {
    return { nodes: [targetPath], edges: [] };
  }

  const activeEdges = includeTypeOnly ? edges : edges.filter((edge) => !edge.isTypeOnly);
  const outgoing = new Map<string, DependencyEdge[]>();

  for (const edge of activeEdges) {
    let list = outgoing.get(edge.fromPath);
    if (!list) {
      list = [];
      outgoing.set(edge.fromPath, list);
    }
    list.push(edge);
  }

  for (const list of outgoing.values()) {
    list.sort((a, b) => a.toPath.localeCompare(b.toPath));
  }

  const visited = new Set<string>([targetPath]);
  const queue: Array<{ path: string; hop: number }> = [{ path: targetPath, hop: 0 }];
  const collectedEdges: DependencyEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (!current || current.hop >= depth) continue;

    const outgoingEdges = outgoing.get(current.path) ?? [];
    for (const edge of outgoingEdges) {
      const edgeKey = `${edge.fromPath}\0${edge.toPath}\0${edge.isTypeOnly ? '1' : '0'}`;
      if (!seenEdgeKeys.has(edgeKey)) {
        seenEdgeKeys.add(edgeKey);
        collectedEdges.push(edge);
      }

      if (!visited.has(edge.toPath)) {
        visited.add(edge.toPath);
        queue.push({ path: edge.toPath, hop: current.hop + 1 });
      }
    }
  }

  const reachedNodes = Array.from(visited)
    .filter((node) => node !== targetPath)
    .sort();

  return {
    nodes: [targetPath, ...reachedNodes],
    edges: collectedEdges,
  };
}
