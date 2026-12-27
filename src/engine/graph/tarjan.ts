import type { CircularCycle, DependencyEdge } from '@/types';

interface SccResult {
  sccs: string[][];
  sccIndexByNode: Map<string, number>;
}

function buildAdjacency(
  vertices: string[],
  edges: DependencyEdge[],
): Map<string, string[]> {
  const adjSets = new Map<string, Set<string>>();
  for (const v of vertices) {
    adjSets.set(v, new Set());
  }
  for (const edge of edges) {
    let targets = adjSets.get(edge.fromPath);
    if (!targets) {
      targets = new Set();
      adjSets.set(edge.fromPath, targets);
    }
    targets.add(edge.toPath);
    if (!adjSets.has(edge.toPath)) {
      adjSets.set(edge.toPath, new Set());
    }
  }

  const adj = new Map<string, string[]>();
  for (const [node, targets] of adjSets) {
    adj.set(node, Array.from(targets).sort());
  }
  return adj;
}

/**
 * Iterative O(V + E) Tarjan's Strongly Connected Components algorithm.
 * Returns only cyclic SCCs (size > 1 or self-loop).
 */
function findCyclicSccs(vertices: string[], adj: Map<string, string[]>): SccResult {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const sccs: string[][] = [];
  const sccIndexByNode = new Map<string, number>();

  interface Frame {
    node: string;
    neighbors: string[];
    neighborIdx: number;
  }

  for (const root of vertices) {
    if (indices.has(root)) continue;

    const callStack: Frame[] = [
      { node: root, neighbors: adj.get(root) ?? [], neighborIdx: 0 },
    ];
    indices.set(root, nextIndex);
    lowlinks.set(root, nextIndex);
    nextIndex += 1;
    tarjanStack.push(root);
    onStack.add(root);

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      if (!frame) break;

      if (frame.neighborIdx < frame.neighbors.length) {
        const neighbor = frame.neighbors[frame.neighborIdx];
        frame.neighborIdx += 1;
        if (neighbor === undefined) continue;

        if (!indices.has(neighbor)) {
          indices.set(neighbor, nextIndex);
          lowlinks.set(neighbor, nextIndex);
          nextIndex += 1;
          tarjanStack.push(neighbor);
          onStack.add(neighbor);
          callStack.push({
            node: neighbor,
            neighbors: adj.get(neighbor) ?? [],
            neighborIdx: 0,
          });
        } else if (onStack.has(neighbor)) {
          const currentLow = lowlinks.get(frame.node) ?? 0;
          const neighborIdxVal = indices.get(neighbor) ?? 0;
          if (neighborIdxVal < currentLow) {
            lowlinks.set(frame.node, neighborIdxVal);
          }
        }
      } else {
        callStack.pop();
        const nodeIdx = indices.get(frame.node) ?? 0;
        const nodeLow = lowlinks.get(frame.node) ?? 0;

        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1];
          if (parent) {
            const parentLow = lowlinks.get(parent.node) ?? 0;
            if (nodeLow < parentLow) {
              lowlinks.set(parent.node, nodeLow);
            }
          }
        }

        if (nodeLow === nodeIdx) {
          const component: string[] = [];
          while (tarjanStack.length > 0) {
            const popped = tarjanStack.pop();
            if (popped === undefined) break;
            onStack.delete(popped);
            component.push(popped);
            if (popped === frame.node) break;
          }

          const isSelfLoop =
            component.length === 1 &&
            component[0] !== undefined &&
            (adj.get(component[0])?.includes(component[0]) ?? false);

          if (component.length > 1 || isSelfLoop) {
            component.sort();
            const sccId = sccs.length;
            sccs.push(component);
            for (const member of component) {
              sccIndexByNode.set(member, sccId);
            }
          }
        }
      }
    }
  }

  return { sccs, sccIndexByNode };
}

function findShortestPathInSet(
  from: string,
  to: string,
  allowed: Set<string>,
  adj: Map<string, string[]>,
): string[] | null {
  if (from === to) return [from];
  const visited = new Set<string>([from]);
  const parent = new Map<string, string>();
  const queue: string[] = [from];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) break;

    const neighbors = adj.get(current) ?? [];
    for (const next of neighbors) {
      if (!allowed.has(next)) continue;
      if (next === to) {
        const path: string[] = [to];
        let step: string | undefined = current;
        while (step !== undefined) {
          path.push(step);
          if (step === from) break;
          step = parent.get(step);
        }
        path.reverse();
        return path;
      }
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, current);
        queue.push(next);
      }
    }
  }

  return null;
}

function buildCanonicalRuntimeLoop(
  sccMembers: string[],
  adj: Map<string, string[]>,
): string[] {
  const start = sccMembers[0];
  if (start === undefined) return [];
  if (sccMembers.length === 1) return [start, start];

  const allowed = new Set(sccMembers);
  const firstHopNeighbors = (adj.get(start) ?? []).filter((n) => allowed.has(n));
  for (const firstHop of firstHopNeighbors) {
    if (firstHop === start) continue;
    const returnPath = findShortestPathInSet(firstHop, start, allowed, adj);
    if (returnPath) {
      return [start, ...returnPath];
    }
  }

  return [...sccMembers, start];
}

function buildCanonicalTypeCycleLoop(
  closingTypeEdges: DependencyEdge[],
  sccMembers: string[],
  adj: Map<string, string[]>,
): string[] {
  const sorted = [...closingTypeEdges].sort((a, b) => {
    const fromCmp = a.fromPath.localeCompare(b.fromPath);
    return fromCmp !== 0 ? fromCmp : a.toPath.localeCompare(b.toPath);
  });
  const allowed = new Set(sccMembers);

  for (const edge of sorted) {
    if (edge.fromPath === edge.toPath) {
      return [edge.fromPath, edge.toPath];
    }
    const returnPath = findShortestPathInSet(edge.toPath, edge.fromPath, allowed, adj);
    if (returnPath) {
      return [edge.fromPath, ...returnPath];
    }
  }

  return buildCanonicalRuntimeLoop(sccMembers, adj);
}

/**
 * Exact O(V + E) Tarjan SCC cycle detector separating runtime cycles
 * (cycles composed solely of `!isTypeOnly` edges) from type-only cycles
 * (cycles that only close when `isTypeOnly` edges are included).
 */
export function detectCircularCycles(
  filePaths: string[],
  edges: DependencyEdge[],
): { circularCycles: CircularCycle[]; edgesWithCircularFlag: DependencyEdge[] } {
  const vertexSet = new Set<string>(filePaths);
  for (const edge of edges) {
    vertexSet.add(edge.fromPath);
    vertexSet.add(edge.toPath);
  }
  const vertices = Array.from(vertexSet).sort();

  const runtimeEdges = edges.filter((edge) => !edge.isTypeOnly);
  const runtimeAdj = buildAdjacency(vertices, runtimeEdges);
  const runtimeResult = findCyclicSccs(vertices, runtimeAdj);

  const combinedAdj = buildAdjacency(vertices, edges);
  const combinedResult = findCyclicSccs(vertices, combinedAdj);

  const circularCycles: CircularCycle[] = [];
  const runtimeCyclePairs = new Set<string>();

  for (const scc of runtimeResult.sccs) {
    const paths = buildCanonicalRuntimeLoop(scc, runtimeAdj);
    if (paths.length >= 2) {
      circularCycles.push({
        id: `runtime:${paths.join('->')}`,
        paths,
        runtimeCycle: true,
      });
    }
    const memberSet = new Set(scc);
    for (const edge of runtimeEdges) {
      if (memberSet.has(edge.fromPath) && memberSet.has(edge.toPath)) {
        runtimeCyclePairs.add(`${edge.fromPath}\0${edge.toPath}`);
      }
    }
  }

  const typeCycleMemberEdgeKeys = new Set<string>();

  for (const scc of combinedResult.sccs) {
    const memberSet = new Set(scc);
    const sccEdges = edges.filter(
      (edge) => memberSet.has(edge.fromPath) && memberSet.has(edge.toPath),
    );

    const closingTypeEdges = sccEdges.filter((edge) => {
      if (!edge.isTypeOnly) return false;
      const fromScc = runtimeResult.sccIndexByNode.get(edge.fromPath);
      const toScc = runtimeResult.sccIndexByNode.get(edge.toPath);
      if (edge.fromPath === edge.toPath) {
        return fromScc === undefined;
      }
      return fromScc === undefined || toScc === undefined || fromScc !== toScc;
    });

    if (closingTypeEdges.length === 0) continue;

    const paths = buildCanonicalTypeCycleLoop(closingTypeEdges, scc, combinedAdj);
    if (paths.length >= 2) {
      circularCycles.push({
        id: `type:${paths.join('->')}`,
        paths,
        runtimeCycle: false,
      });
    }

    for (const edge of sccEdges) {
      typeCycleMemberEdgeKeys.add(
        `${edge.fromPath}\0${edge.toPath}\0${edge.isTypeOnly ? '1' : '0'}`,
      );
    }
  }

  circularCycles.sort((a, b) => {
    if (a.runtimeCycle !== b.runtimeCycle) {
      return a.runtimeCycle ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  const edgesWithCircularFlag: DependencyEdge[] = edges.map((edge) => {
    const isRuntimeMember =
      !edge.isTypeOnly && runtimeCyclePairs.has(`${edge.fromPath}\0${edge.toPath}`);
    const isTypeMember = typeCycleMemberEdgeKeys.has(
      `${edge.fromPath}\0${edge.toPath}\0${edge.isTypeOnly ? '1' : '0'}`,
    );
    return {
      ...edge,
      isCircularMember: isRuntimeMember || isTypeMember,
    };
  });

  return { circularCycles, edgesWithCircularFlag };
}
