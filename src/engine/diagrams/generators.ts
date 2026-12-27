import { detectCircularCycles } from '@/engine/graph';
import type { CodeSymbol, DependencyEdge, DiagramArtifact, IndexedFile, RepoIndex } from '@/types';

export type DiagramNodeBinding = DiagramArtifact['nodeBindings'][string];

export interface SystemArchitectureOptions {
  maxExternalDeps?: number;
}

export interface DependencyGraphOptions {
  hideTypeOnly?: boolean;
  highlightCycles?: boolean;
  focusPath?: string;
  hops?: 1 | 2 | 3;
  direction?: 'upstream' | 'downstream' | 'both';
  blastRadiusPaths?: ReadonlySet<string>;
  maxNodes?: number;
}

export interface SequenceDiagramOptions {
  entryFilePath?: string;
  maxSteps?: number;
}

export interface DataModelOptions {
  maxSymbols?: number;
}

export interface DiagramGenerationOptions {
  architecture?: SystemArchitectureOptions;
  dependency?: DependencyGraphOptions;
  sequence?: SequenceDiagramOptions;
  dataModel?: DataModelOptions;
}

const DATA_MODEL_KINDS = new Set<CodeSymbol['kind']>([
  'interface',
  'type',
  'class',
  'struct',
  'enum',
  'table',
]);

function fnv1aHex8(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function fileBasename(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? filePath;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Generates a deterministic, collision-resistant alphanumeric+underscore Mermaid node ID.
 * Prefix ensures IDs can never start with a digit or collide with Mermaid reserved keywords.
 */
export function sanitizeNodeId(raw: string, prefix = 'n'): string {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9]/g, '') || 'n';
  const base = fileBasename(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  const hash = fnv1aHex8(raw);
  return base ? `${safePrefix}_${base}_${hash}` : `${safePrefix}_${hash}`;
}

/**
 * Strips all HTML tags and stray angle brackets (`<`, `>`) so labels stay safe in strict Mermaid mode.
 */
export function stripHtmlTags(raw: string): string {
  return collapseWhitespace(raw.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' '));
}

/**
 * Sanitizes text intended for quoted Mermaid labels: strips HTML/angle brackets,
 * converts double quotes to single quotes, and removes control/newline characters.
 */
export function sanitizeMermaidLabel(raw: string): string {
  const cleaned = stripHtmlTags(raw)
    .replace(/"/g, "'")
    .replace(/[`]/g, '')
    .replace(/;/g, ',')
    .replace(/#/g, '');
  return collapseWhitespace(cleaned) || 'unnamed';
}

/**
 * Wraps a strictly sanitized label in double quotes so parens, brackets, slashes,
 * and colons are always parseable across Mermaid diagram grammars.
 */
export function quoteMermaidLabel(raw: string): string {
  return `"${sanitizeMermaidLabel(raw)}"`;
}

function sanitizeSequenceText(raw: string, maxLen = 72): string {
  const cleaned = sanitizeMermaidLabel(raw).replace(/:/g, ' -').slice(0, maxLen).trim();
  return cleaned || 'call';
}

function sanitizeSequenceParticipantLabel(raw: string, maxLen = 64): string {
  const cleaned = sanitizeMermaidLabel(raw)
    .replace(/:/g, ' -')
    .replace(/\r?\n/g, ' ')
    .slice(0, maxLen)
    .trim();
  return cleaned || 'module';
}

function sanitizeClassMember(raw: string, maxLen = 78): string {
  const cleaned = stripHtmlTags(raw)
    .replace(/"/g, "'")
    .replace(/[{};~`]/g, ' ')
    .replace(/\r?\n/g, ' ');
  return collapseWhitespace(cleaned).slice(0, maxLen) || 'member';
}

function countFindingsForPaths(index: RepoIndex, filePaths: readonly string[]): number {
  if (filePaths.length === 0 || index.preScanFindings.length === 0) return 0;
  const pathSet = new Set(filePaths);
  let count = 0;
  for (const finding of index.preScanFindings) {
    if (pathSet.has(finding.filePath)) {
      count += 1;
    }
  }
  return count;
}

function computeGroupBoundaryMetrics(
  index: RepoIndex,
  filePaths: readonly string[],
): { fanIn: number; fanOut: number } {
  const memberSet = new Set(filePaths);
  const incoming = new Set<string>();
  const outgoing = new Set<string>();

  for (const edge of index.edges) {
    if (edge.fromPath === edge.toPath) continue;
    const fromInside = memberSet.has(edge.fromPath);
    const toInside = memberSet.has(edge.toPath);
    if (!fromInside && toInside) {
      incoming.add(edge.fromPath);
    } else if (fromInside && !toInside) {
      outgoing.add(edge.toPath);
    }
  }

  return { fanIn: incoming.size, fanOut: outgoing.size };
}

function normalizeBarePackageName(specifier: string): string | null {
  const trimmed = specifier.trim();
  if (!trimmed || trimmed.startsWith('.') || trimmed.startsWith('/') || trimmed.startsWith('@/')) {
    return null;
  }
  if (trimmed.startsWith('node:')) {
    return trimmed;
  }
  if (trimmed.startsWith('@')) {
    const [scope, pkg] = trimmed.split('/');
    if (scope && pkg) return `${scope}/${pkg}`;
    return trimmed;
  }
  const [pkg] = trimmed.split('/');
  return pkg ?? null;
}

function isFileImportingDep(file: IndexedFile, dep: string): boolean {
  const depLower = dep.toLowerCase();
  const depNormalized = depLower.replace(/[-_]/g, '');
  for (const raw of file.importsRaw) {
    const bare = normalizeBarePackageName(raw);
    if (!bare) continue;
    const bareLower = bare.toLowerCase();
    if (bareLower === depLower || bareLower.replace(/[-_]/g, '') === depNormalized) {
      return true;
    }
  }
  return false;
}

function collectRuntimeCyclePaths(index: RepoIndex, edges: readonly DependencyEdge[]): Set<string> {
  const { circularCycles } = detectCircularCycles(Object.keys(index.files), [...edges]);
  const runtimePaths = new Set<string>();
  for (const cycle of circularCycles) {
    if (cycle.runtimeCycle) {
      for (const path of cycle.paths) {
        runtimePaths.add(path);
      }
    }
  }
  return runtimePaths;
}

function collectNeighborhoodSubgraph(
  edges: readonly DependencyEdge[],
  focusPath: string,
  hops: 1 | 2 | 3,
  direction: 'upstream' | 'downstream' | 'both',
): { nodes: Set<string>; edges: DependencyEdge[] } {
  const included = new Set<string>([focusPath]);

  const expand = (mode: 'upstream' | 'downstream') => {
    const adj = new Map<string, string[]>();
    for (const edge of edges) {
      if (edge.fromPath === edge.toPath) continue;
      const from = mode === 'downstream' ? edge.fromPath : edge.toPath;
      const to = mode === 'downstream' ? edge.toPath : edge.fromPath;
      let list = adj.get(from);
      if (!list) {
        list = [];
        adj.set(from, list);
      }
      list.push(to);
    }
    for (const list of adj.values()) {
      list.sort();
    }

    const visited = new Set<string>([focusPath]);
    const queue: Array<{ path: string; hop: number }> = [{ path: focusPath, hop: 0 }];
    let head = 0;

    while (head < queue.length) {
      const current = queue[head];
      head += 1;
      if (!current || current.hop >= hops) continue;
      const neighbors = adj.get(current.path) ?? [];
      for (const next of neighbors) {
        if (visited.has(next)) continue;
        visited.add(next);
        included.add(next);
        queue.push({ path: next, hop: current.hop + 1 });
      }
    }
  };

  if (direction === 'upstream' || direction === 'both') {
    expand('upstream');
  }
  if (direction === 'downstream' || direction === 'both') {
    expand('downstream');
  }

  // Keep every active edge whose endpoints both live inside the neighborhood so cycles remain intact.
  const subEdges = edges.filter((e) => included.has(e.fromPath) && included.has(e.toPath));
  return { nodes: included, edges: subEdges };
}

/**
 * Generator 1: System Architecture (`flowchart TD`) from `RepoIndex.subsystems` + `externalDeps`.
 */
export function generateSystemArchitectureDiagram(
  index: RepoIndex,
  options: SystemArchitectureOptions = {},
): DiagramArtifact {
  const maxExternalDeps = options.maxExternalDeps ?? 12;
  const nodeBindings: Record<string, DiagramNodeBinding> = {};
  const lines: string[] = [
    'flowchart TD',
    '  classDef storageNode fill:#132a2e,stroke:#2dd4bf,color:#e6edf3,stroke-width:1.5px',
    '  classDef cycleCluster fill:#2b1524,stroke:#f472b6,color:#e6edf3,stroke-width:2px',
    '  classDef extNode fill:#1a2234,stroke:#94a3b8,color:#cbd5e1,stroke-dasharray: 4 3',
  ];

  const clusters =
    index.subsystems.length > 0
      ? [...index.subsystems].sort((a, b) => a.id.localeCompare(b.id))
      : Object.keys(index.files).length > 0
        ? [
            {
              id: 'repo-root',
              label: index.name,
              role: 'core' as const,
              filePaths: Object.keys(index.files).sort(),
              internalEdgeCount: index.edges.length,
              outboundClusterIds: [],
            },
          ]
        : [];

  if (clusters.length === 0) {
    lines.push('  n_empty["No indexed files"]');
    return {
      id: `arch-${sanitizeNodeId(index.repoId, 'a')}`,
      title: `System Architecture — ${index.name}`,
      kind: 'system_architecture',
      mermaidSource: lines.join('\n'),
      validationStatus: 'ast_fallback',
      repairAttempts: 0,
      nodeBindings,
    };
  }

  const runtimeCyclePaths = collectRuntimeCyclePaths(index, index.edges);
  const clusterIdByFile = new Map<string, string>();
  const mermaidIdByCluster = new Map<string, string>();

  const storageNodeIds: string[] = [];
  const cycleClusterNodeIds: string[] = [];

  for (const cluster of clusters) {
    const nodeId = sanitizeNodeId(cluster.id, 'n');
    mermaidIdByCluster.set(cluster.id, nodeId);
    for (const filePath of cluster.filePaths) {
      clusterIdByFile.set(filePath, cluster.id);
    }

    const { fanIn, fanOut } = computeGroupBoundaryMetrics(index, cluster.filePaths);
    const findingCount = countFindingsForPaths(index, cluster.filePaths);
    const hasCycle = cluster.filePaths.some((fp) => runtimeCyclePaths.has(fp));
    const fileLabel = cluster.filePaths.length === 1 ? '1 file' : `${cluster.filePaths.length} files`;
    const findingsSuffix = findingCount > 0 ? ` | ${findingCount} finding${findingCount === 1 ? '' : 's'}` : '';
    const cycleSuffix = hasCycle ? ' [CYCLE]' : '';
    const labelText = `${cluster.label} (${cluster.role}, ${fileLabel}${findingsSuffix})${cycleSuffix}`;
    const quoted = quoteMermaidLabel(labelText);

    if (cluster.role === 'storage') {
      lines.push(`  ${nodeId}[(${quoted})]`);
      storageNodeIds.push(nodeId);
    } else {
      lines.push(`  ${nodeId}[${quoted}]`);
    }

    if (hasCycle) {
      cycleClusterNodeIds.push(nodeId);
    }

    nodeBindings[nodeId] = {
      label: stripHtmlTags(cluster.label) || cluster.id,
      role: cluster.role,
      filePaths: [...cluster.filePaths].sort(),
      fanIn,
      fanOut,
      findingCount,
    };
  }

  // Cross-cluster edge counts derived from actual edges + declared outboundClusterIds
  const pairCounts = new Map<string, number>();
  for (const edge of index.edges) {
    const fromCluster = clusterIdByFile.get(edge.fromPath);
    const toCluster = clusterIdByFile.get(edge.toPath);
    if (!fromCluster || !toCluster || fromCluster === toCluster) continue;
    const key = `${fromCluster}\0${toCluster}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  for (const cluster of clusters) {
    for (const targetId of cluster.outboundClusterIds) {
      if (targetId === cluster.id || !mermaidIdByCluster.has(targetId)) continue;
      const key = `${cluster.id}\0${targetId}`;
      if (!pairCounts.has(key)) {
        pairCounts.set(key, 1);
      }
    }
  }

  const sortedEdges = Array.from(pairCounts.entries()).sort(([a], [b]) => a.localeCompare(b));
  for (const [key, count] of sortedEdges) {
    const [fromCluster, toCluster] = key.split('\0');
    if (!fromCluster || !toCluster) continue;
    const fromNode = mermaidIdByCluster.get(fromCluster);
    const toNode = mermaidIdByCluster.get(toCluster);
    if (!fromNode || !toNode) continue;
    if (count > 1) {
      lines.push(`  ${fromNode} -->|"${count} imports"| ${toNode}`);
    } else {
      lines.push(`  ${fromNode} --> ${toNode}`);
    }
  }

  // External dependencies subgraph
  const externalDeps = [...new Set(index.externalDeps)].sort().slice(0, maxExternalDeps);
  const extNodeIds: string[] = [];

  if (externalDeps.length > 0) {
    lines.push('  subgraph ext_deps ["External Packages"]');
    for (const dep of externalDeps) {
      const extId = sanitizeNodeId(dep, 'ext');
      extNodeIds.push(extId);
      lines.push(`    ${extId}([${quoteMermaidLabel(dep)}])`);

      const importingFiles: string[] = [];
      for (const file of Object.values(index.files)) {
        if (isFileImportingDep(file, dep)) {
          importingFiles.push(file.path);
        }
      }
      importingFiles.sort();

      nodeBindings[extId] = {
        label: stripHtmlTags(dep) || dep,
        role: 'external',
        filePaths: importingFiles,
        fanIn: importingFiles.length,
        fanOut: 0,
        findingCount: 0,
      };
    }
    lines.push('  end');

    const emittedExtEdges = new Set<string>();
    for (const dep of externalDeps) {
      const extId = sanitizeNodeId(dep, 'ext');
      const binding = nodeBindings[extId];
      if (!binding) continue;
      for (const filePath of binding.filePaths) {
        const clusterId = clusterIdByFile.get(filePath);
        if (!clusterId) continue;
        const clusterNodeId = mermaidIdByCluster.get(clusterId);
        if (!clusterNodeId) continue;
        const key = `${clusterNodeId}\0${extId}`;
        if (!emittedExtEdges.has(key)) {
          emittedExtEdges.add(key);
          lines.push(`  ${clusterNodeId} -.-> ${extId}`);
        }
      }
    }
  }

  if (storageNodeIds.length > 0) {
    lines.push(`  class ${storageNodeIds.join(',')} storageNode`);
  }
  if (cycleClusterNodeIds.length > 0) {
    lines.push(`  class ${cycleClusterNodeIds.join(',')} cycleCluster`);
  }
  if (extNodeIds.length > 0) {
    lines.push(`  class ${extNodeIds.join(',')} extNode`);
  }

  return {
    id: `arch-${sanitizeNodeId(index.repoId, 'a')}`,
    title: `System Architecture — ${index.name}`,
    kind: 'system_architecture',
    mermaidSource: lines.join('\n'),
    validationStatus: 'ast_fallback',
    repairAttempts: 0,
    nodeBindings,
  };
}

/**
 * Generator 2: Module Dependency Graph (`flowchart LR`) with runtime vs type-only cycle
 * highlighting, `hideTypeOnly`, N-hop focus subgraph isolation, and blast-radius styling.
 */
export function generateDependencyGraphDiagram(
  index: RepoIndex,
  options: DependencyGraphOptions = {},
): DiagramArtifact {
  const hideTypeOnly = options.hideTypeOnly ?? false;
  const highlightCycles = options.highlightCycles ?? true;
  const maxNodes = options.maxNodes ?? 80;
  const blastRadiusPaths = options.blastRadiusPaths;
  const nodeBindings: Record<string, DiagramNodeBinding> = {};

  const allFilePaths = Object.keys(index.files).sort();
  const lines: string[] = [
    'flowchart LR',
    '  classDef normalNode fill:#161c27,stroke:#334155,color:#e6edf3,stroke-width:1px',
    '  classDef focusNode fill:#0c2d48,stroke:#60a5fa,color:#e6edf3,stroke-width:2.5px',
    '  classDef blastNode fill:#3b1219,stroke:#f87171,color:#e6edf3,stroke-width:2px',
    '  classDef cycleNode fill:#2b1524,stroke:#f472b6,color:#e6edf3,stroke-width:2px',
    '  classDef typeCycleNode fill:#2c2210,stroke:#fbbf24,color:#e6edf3,stroke-width:1.5px,stroke-dasharray: 4 3',
  ];

  if (allFilePaths.length === 0) {
    lines.push('  n_empty["No indexed files"]');
    return {
      id: `deps-${sanitizeNodeId(index.repoId, 'd')}`,
      title: `Module Dependencies — ${index.name}`,
      kind: 'dependency_graph',
      mermaidSource: lines.join('\n'),
      validationStatus: 'ast_fallback',
      repairAttempts: 0,
      nodeBindings,
    };
  }

  const activeEdges = hideTypeOnly
    ? index.edges.filter((edge) => !edge.isTypeOnly)
    : [...index.edges];

  // Re-evaluate cycles on active edges so runtime vs type-only cycles remain exact
  const { circularCycles } = detectCircularCycles(allFilePaths, activeEdges);
  const runtimeCycleFiles = new Set<string>();
  const typeCycleFiles = new Set<string>();
  const runtimeCycleEdgeKeys = new Set<string>();
  const typeCycleEdgeKeys = new Set<string>();

  for (const cycle of circularCycles) {
    const targetFiles = cycle.runtimeCycle ? runtimeCycleFiles : typeCycleFiles;
    const targetEdges = cycle.runtimeCycle ? runtimeCycleEdgeKeys : typeCycleEdgeKeys;
    for (let i = 0; i < cycle.paths.length; i += 1) {
      const p = cycle.paths[i];
      if (p) targetFiles.add(p);
      if (i + 1 < cycle.paths.length) {
        const next = cycle.paths[i + 1];
        if (p && next) {
          targetEdges.add(`${p}\0${next}`);
        }
      }
    }
  }

  // Choose included nodes and edges (N-hop focus isolator or capped graph)
  const validFocusPath =
    options.focusPath && index.files[options.focusPath] ? options.focusPath : undefined;

  let includedFiles: string[];
  let selectedEdges: DependencyEdge[];

  if (validFocusPath) {
    const hops = options.hops ?? 2;
    const direction = options.direction ?? 'both';
    const sub = collectNeighborhoodSubgraph(activeEdges, validFocusPath, hops, direction);
    includedFiles = Array.from(sub.nodes).sort();
    selectedEdges = sub.edges;
  } else {
    const connectedSet = new Set<string>();
    for (const edge of activeEdges) {
      if (index.files[edge.fromPath]) connectedSet.add(edge.fromPath);
      if (index.files[edge.toPath]) connectedSet.add(edge.toPath);
    }
    if (blastRadiusPaths) {
      for (const path of blastRadiusPaths) {
        if (index.files[path]) connectedSet.add(path);
      }
    }

    const candidates = connectedSet.size > 0 ? Array.from(connectedSet) : [...allFilePaths];
    candidates.sort((a, b) => {
      const score = (p: string) => {
        const f = index.files[p];
        let s = f ? f.hubScore : 0;
        if (blastRadiusPaths?.has(p)) s += 4;
        if (runtimeCycleFiles.has(p)) s += 3;
        if (typeCycleFiles.has(p)) s += 2;
        if (connectedSet.has(p)) s += 1;
        if (f?.isEntryPoint) s += 0.5;
        return s;
      };
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : a.localeCompare(b);
    });

    includedFiles = candidates.slice(0, maxNodes).sort();
    const includedSet = new Set(includedFiles);
    selectedEdges = activeEdges.filter(
      (e) => includedSet.has(e.fromPath) && includedSet.has(e.toPath),
    );
  }

  const nodeIdByPath = new Map<string, string>();
  const classGroups: Record<
    'focusNode' | 'blastNode' | 'cycleNode' | 'typeCycleNode' | 'normalNode',
    string[]
  > = {
    focusNode: [],
    blastNode: [],
    cycleNode: [],
    typeCycleNode: [],
    normalNode: [],
  };

  for (const filePath of includedFiles) {
    const file = index.files[filePath];
    if (!file) continue;

    const nodeId = sanitizeNodeId(filePath, 'n');
    nodeIdByPath.set(filePath, nodeId);

    const isFocus = filePath === validFocusPath;
    const isBlast = Boolean(blastRadiusPaths?.has(filePath));
    const isRuntimeCycle = highlightCycles && runtimeCycleFiles.has(filePath);
    const isTypeCycle = highlightCycles && !isRuntimeCycle && typeCycleFiles.has(filePath);

    let role: string = file.isEntryPoint ? 'entry' : file.isTestFile ? 'test' : 'module';
    const tags: string[] = [];

    if (isFocus) {
      role = 'focus';
      tags.push('[FOCUS]');
      classGroups.focusNode.push(nodeId);
    } else if (isBlast) {
      role = 'blast-radius';
      tags.push('[BLAST]');
      classGroups.blastNode.push(nodeId);
    } else if (isRuntimeCycle) {
      role = 'cycle';
      tags.push('[CYCLE]');
      classGroups.cycleNode.push(nodeId);
    } else if (isTypeCycle) {
      role = 'type-cycle';
      tags.push('[TYPE-CYCLE]');
      classGroups.typeCycleNode.push(nodeId);
    } else {
      classGroups.normalNode.push(nodeId);
    }

    const findingCount = countFindingsForPaths(index, [filePath]);
    const labelText = tags.length > 0 ? `${filePath} ${tags.join(' ')}` : filePath;
    lines.push(`  ${nodeId}[${quoteMermaidLabel(labelText)}]`);

    nodeBindings[nodeId] = {
      label: stripHtmlTags(filePath) || filePath,
      role,
      filePaths: [filePath],
      fanIn: file.fanIn,
      fanOut: file.fanOut,
      findingCount,
    };
  }

  const sortedEdges = [...selectedEdges].sort((a, b) => {
    const cmpFrom = a.fromPath.localeCompare(b.fromPath);
    if (cmpFrom !== 0) return cmpFrom;
    const cmpTo = a.toPath.localeCompare(b.toPath);
    if (cmpTo !== 0) return cmpTo;
    return Number(a.isTypeOnly) - Number(b.isTypeOnly);
  });

  const seenEdgeKeys = new Set<string>();
  for (const edge of sortedEdges) {
    const fromId = nodeIdByPath.get(edge.fromPath);
    const toId = nodeIdByPath.get(edge.toPath);
    if (!fromId || !toId || fromId === toId) continue;
    const key = `${fromId}\0${toId}\0${edge.isTypeOnly ? '1' : '0'}`;
    if (seenEdgeKeys.has(key)) continue;
    seenEdgeKeys.add(key);

    const edgePair = `${edge.fromPath}\0${edge.toPath}`;
    const isRuntimeCycleEdge =
      highlightCycles && !edge.isTypeOnly && runtimeCycleEdgeKeys.has(edgePair);
    const isTypeCycleEdge = highlightCycles && edge.isTypeOnly && typeCycleEdgeKeys.has(edgePair);

    if (isRuntimeCycleEdge) {
      lines.push(`  ${fromId} ==>|"cycle"| ${toId}`);
    } else if (isTypeCycleEdge) {
      lines.push(`  ${fromId} -.->|"type cycle"| ${toId}`);
    } else if (edge.isTypeOnly) {
      lines.push(`  ${fromId} -.->|"type"| ${toId}`);
    } else {
      lines.push(`  ${fromId} --> ${toId}`);
    }
  }

  for (const [cls, ids] of Object.entries(classGroups)) {
    if (ids.length > 0) {
      lines.push(`  class ${ids.join(',')} ${cls}`);
    }
  }

  const titleSuffix = validFocusPath ? ` (${fileBasename(validFocusPath)}, ${options.hops ?? 2}-hop)` : '';
  return {
    id: `deps-${sanitizeNodeId(`${index.repoId}-${validFocusPath ?? 'all'}-${hideTypeOnly ? 'rt' : 'full'}`, 'd')}`,
    title: `Module Dependencies — ${index.name}${titleSuffix}`,
    kind: 'dependency_graph',
    mermaidSource: lines.join('\n'),
    validationStatus: 'ast_fallback',
    repairAttempts: 0,
    nodeBindings,
  };
}

function chooseSequenceEntryFile(index: RepoIndex, preferredPath?: string): string | undefined {
  if (preferredPath && index.files[preferredPath]) return preferredPath;

  const routeFileCounts = new Map<string, number>();
  for (const symbol of Object.values(index.symbols)) {
    if (symbol.kind === 'route') {
      routeFileCounts.set(symbol.filePath, (routeFileCounts.get(symbol.filePath) ?? 0) + 1);
    }
  }

  const candidates = Object.values(index.files).sort((a, b) => {
    const aRoutes = routeFileCounts.get(a.path) ?? 0;
    const bRoutes = routeFileCounts.get(b.path) ?? 0;
    if (a.isEntryPoint !== b.isEntryPoint) return a.isEntryPoint ? -1 : 1;
    if (aRoutes !== bRoutes) return bRoutes - aRoutes;
    if (a.isTestFile !== b.isTestFile) return a.isTestFile ? 1 : -1;
    if (a.fanOut !== b.fanOut) return b.fanOut - a.fanOut;
    return a.path.localeCompare(b.path);
  });

  return candidates[0]?.path;
}

/**
 * Generator 3: Request / Data-Flow Sequence (`sequenceDiagram`) tracing an entry handler
 * down through called internal modules and external/DB boundaries without unbalanced activations.
 */
export function generateSequenceDiagram(
  index: RepoIndex,
  options: SequenceDiagramOptions = {},
): DiagramArtifact {
  const maxSteps = Math.max(1, options.maxSteps ?? 18);
  const nodeBindings: Record<string, DiagramNodeBinding> = {};
  const lines: string[] = ['sequenceDiagram'];

  const entryPath = chooseSequenceEntryFile(index, options.entryFilePath);
  if (!entryPath) {
    lines.push('  participant p_empty as No indexed files');
    return {
      id: `seq-${sanitizeNodeId(index.repoId, 's')}`,
      title: `Sequence Flow — ${index.name}`,
      kind: 'sequence',
      mermaidSource: lines.join('\n'),
      validationStatus: 'ast_fallback',
      repairAttempts: 0,
      nodeBindings,
    };
  }

  const runtimeEdges = index.edges.filter((edge) => !edge.isTypeOnly);
  const edges = runtimeEdges.length > 0 ? runtimeEdges : index.edges;
  const outgoing = new Map<string, DependencyEdge[]>();
  for (const edge of edges) {
    if (edge.fromPath === edge.toPath) continue;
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

  const clusterRoleByFile = new Map<string, string>();
  for (const cluster of index.subsystems) {
    for (const filePath of cluster.filePaths) {
      clusterRoleByFile.set(filePath, cluster.role);
    }
  }

  const participantIdByKey = new Map<string, string>();
  const participantDecls: string[] = [];

  const ensureParticipant = (filePath: string): string => {
    const existing = participantIdByKey.get(filePath);
    if (existing) return existing;
    const pid = sanitizeNodeId(filePath, 'p');
    participantIdByKey.set(filePath, pid);

    const file = index.files[filePath];
    const role = clusterRoleByFile.get(filePath) ?? (file?.isEntryPoint ? 'entry' : 'module');
    const label = `${fileBasename(filePath)} (${role})`;
    participantDecls.push(`  participant ${pid} as ${sanitizeSequenceParticipantLabel(label)}`);

    nodeBindings[pid] = {
      label: stripHtmlTags(filePath) || filePath,
      role,
      filePaths: [filePath],
      fanIn: file?.fanIn ?? 0,
      fanOut: file?.fanOut ?? 0,
      findingCount: countFindingsForPaths(index, [filePath]),
    };
    return pid;
  };

  const callerId = 'p_caller';
  participantDecls.push(`  actor ${callerId} as Caller`);
  const entryId = ensureParticipant(entryPath);

  const entryRouteSymbol = Object.values(index.symbols).find(
    (s) => s.filePath === entryPath && s.kind === 'route',
  );
  const entryAction = entryRouteSymbol
    ? sanitizeSequenceText(entryRouteSymbol.name)
    : sanitizeSequenceText(`invoke ${fileBasename(entryPath)}`);

  const messageLines: string[] = [`  ${callerId}->>${entryId}: ${entryAction}`];
  const visitedPaths = new Set<string>([entryPath]);
  const visitedEdges = new Set<string>();
  const queue: string[] = [entryPath];
  let steps = 0;

  while (queue.length > 0 && steps < maxSteps) {
    const current = queue.shift();
    if (!current) continue;
    const fromId = ensureParticipant(current);
    const outEdges = outgoing.get(current) ?? [];

    for (const edge of outEdges) {
      if (steps >= maxSteps) break;
      const edgeKey = `${edge.fromPath}\0${edge.toPath}`;
      if (visitedEdges.has(edgeKey)) continue;
      visitedEdges.add(edgeKey);

      const toId = ensureParticipant(edge.toPath);
      const symbolPreview =
        edge.importedSymbols.length > 0
          ? edge.importedSymbols.slice(0, 3).join(', ')
          : `call ${fileBasename(edge.toPath)}`;
      const msg = sanitizeSequenceText(symbolPreview);

      if (visitedPaths.has(edge.toPath)) {
        messageLines.push(`  Note over ${fromId},${toId}: cycle ref - ${msg}`);
        steps += 1;
        continue;
      }

      messageLines.push(`  ${fromId}->>${toId}: ${msg}`);
      messageLines.push(`  ${toId}-->>${fromId}: result`);
      visitedPaths.add(edge.toPath);
      queue.push(edge.toPath);
      steps += 1;
    }
  }

  // Attach inferred external dependency boundary call for leaf/entry modules when budget permits
  if (steps < maxSteps && index.externalDeps.length > 0) {
    const externalDeps = [...new Set(index.externalDeps)].sort();
    for (const filePath of visitedPaths) {
      if (steps >= maxSteps) break;
      const file = index.files[filePath];
      if (!file) continue;
      for (const dep of externalDeps) {
        if (steps >= maxSteps) break;
        if (!isFileImportingDep(file, dep)) continue;
        const extKey = `ext:${dep}`;
        let extId = participantIdByKey.get(extKey);
        if (!extId) {
          extId = sanitizeNodeId(extKey, 'ext');
          participantIdByKey.set(extKey, extId);
          participantDecls.push(
            `  participant ${extId} as ${sanitizeSequenceParticipantLabel(`${dep} (external)`)}`,
          );
          nodeBindings[extId] = {
            label: stripHtmlTags(dep) || dep,
            role: 'external',
            filePaths: [filePath],
            fanIn: 1,
            fanOut: 0,
            findingCount: 0,
          };
        }
        const fromId = ensureParticipant(filePath);
        messageLines.push(`  ${fromId}->>${extId}: ${sanitizeSequenceText(`use ${dep}`)}`);
        steps += 1;
      }
    }
  }

  messageLines.push(`  ${entryId}-->>${callerId}: response`);
  lines.push(...participantDecls, ...messageLines);

  return {
    id: `seq-${sanitizeNodeId(`${index.repoId}-${entryPath}`, 's')}`,
    title: `Sequence Flow — ${fileBasename(entryPath)}`,
    kind: 'sequence',
    mermaidSource: lines.join('\n'),
    validationStatus: 'ast_fallback',
    repairAttempts: 0,
    nodeBindings,
  };
}

function stereotypeForSymbolKind(kind: CodeSymbol['kind']): string | null {
  switch (kind) {
    case 'interface':
      return '<<interface>>';
    case 'type':
      return '<<type>>';
    case 'enum':
      return '<<enumeration>>';
    case 'struct':
      return '<<struct>>';
    case 'table':
      return '<<table>>';
    default:
      return null;
  }
}

function extractClassMembers(symbol: CodeSymbol, childMethods: readonly CodeSymbol[]): string[] {
  const members: string[] = [];

  // Pull body inside braces/parens if present in signature for richer fields
  const bodyMatch = /\{([^}]*)\}/.exec(symbol.signature) ?? /\(([^)]*)\)/.exec(symbol.signature);
  if (bodyMatch?.[1]) {
    const rawParts = bodyMatch[1]
      .split(/[;,\n]+/)
      .map((part) => sanitizeClassMember(part, 60))
      .filter((part) => part.length > 0);
    for (const part of rawParts.slice(0, 8)) {
      members.push(`    +${part}`);
    }
  } else {
    const sigLine = sanitizeClassMember(symbol.signature, 72);
    if (sigLine) {
      members.push(`    +${sigLine}`);
    }
  }

  for (const method of childMethods.slice(0, 6)) {
    const methodSig = sanitizeClassMember(`${method.name}()`, 60);
    members.push(`    +${methodSig}`);
  }

  return members;
}

/**
 * Generator 4: Data / Type Model (`classDiagram`) built from AST `interface`, `type`,
 * `class`, `struct`, `enum`, and `table` symbols (with module fallback for procedural repos).
 */
export function generateDataModelDiagram(
  index: RepoIndex,
  options: DataModelOptions = {},
): DiagramArtifact {
  const maxSymbols = Math.max(1, options.maxSymbols ?? 30);
  const nodeBindings: Record<string, DiagramNodeBinding> = {};
  const lines: string[] = ['classDiagram'];

  const modelSymbols = Object.values(index.symbols)
    .filter((symbol) => DATA_MODEL_KINDS.has(symbol.kind))
    .sort((a, b) => {
      if (a.exported !== b.exported) return a.exported ? -1 : 1;
      const cmpPath = a.filePath.localeCompare(b.filePath);
      if (cmpPath !== 0) return cmpPath;
      return a.startLine - b.startLine;
    })
    .slice(0, maxSymbols);

  if (modelSymbols.length === 0) {
    // Fallback for procedural repos (e.g., pure function Python services): show module classes
    const files = Object.values(index.files)
      .filter((f) => !f.isTestFile)
      .sort((a, b) => b.hubScore - a.hubScore || a.path.localeCompare(b.path))
      .slice(0, Math.min(12, maxSymbols));

    if (files.length === 0) {
      lines.push('  class m_empty["No models found"]');
      return {
        id: `model-${sanitizeNodeId(index.repoId, 'm')}`,
        title: `Data / Type Model — ${index.name}`,
        kind: 'data_model',
        mermaidSource: lines.join('\n'),
        validationStatus: 'ast_fallback',
        repairAttempts: 0,
        nodeBindings,
      };
    }

    const classIdByFile = new Map<string, string>();
    for (const file of files) {
      const classId = sanitizeNodeId(file.path, 'm');
      classIdByFile.set(file.path, classId);
      const label = sanitizeMermaidLabel(fileBasename(file.path));
      lines.push(`  class ${classId}["${label}"] {`);
      lines.push('    <<module>>');
      const fileSymbols = file.symbolIds
        .map((id) => index.symbols[id])
        .filter((s): s is CodeSymbol => Boolean(s))
        .slice(0, 6);
      if (fileSymbols.length > 0) {
        for (const sym of fileSymbols) {
          lines.push(`    +${sanitizeClassMember(`${sym.name}()`, 60)}`);
        }
      } else {
        lines.push(`    +${file.lineCount} lines`);
      }
      lines.push('  }');

      nodeBindings[classId] = {
        label: stripHtmlTags(file.path) || file.path,
        role: 'module',
        filePaths: [file.path],
        fanIn: file.fanIn,
        fanOut: file.fanOut,
        findingCount: countFindingsForPaths(index, [file.path]),
      };
    }

    const seenRels = new Set<string>();
    for (const edge of index.edges) {
      const fromId = classIdByFile.get(edge.fromPath);
      const toId = classIdByFile.get(edge.toPath);
      if (!fromId || !toId || fromId === toId) continue;
      const key = `${fromId}\0${toId}`;
      if (seenRels.has(key)) continue;
      seenRels.add(key);
      lines.push(`  ${fromId} ..> ${toId} : imports`);
    }

    return {
      id: `model-${sanitizeNodeId(index.repoId, 'm')}`,
      title: `Data / Type Model — ${index.name}`,
      kind: 'data_model',
      mermaidSource: lines.join('\n'),
      validationStatus: 'ast_fallback',
      repairAttempts: 0,
      nodeBindings,
    };
  }

  const methodsByParent = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    if (sym.parentSymbolId) {
      let bucket = methodsByParent.get(sym.parentSymbolId);
      if (!bucket) {
        bucket = [];
        methodsByParent.set(sym.parentSymbolId, bucket);
      }
      bucket.push(sym);
    }
  }

  const classIdBySymbolId = new Map<string, string>();
  const symbolsByFile = new Map<string, CodeSymbol[]>();

  for (const symbol of modelSymbols) {
    const classId = sanitizeNodeId(symbol.id, 'm');
    classIdBySymbolId.set(symbol.id, classId);

    let fileBucket = symbolsByFile.get(symbol.filePath);
    if (!fileBucket) {
      fileBucket = [];
      symbolsByFile.set(symbol.filePath, fileBucket);
    }
    fileBucket.push(symbol);

    const label = sanitizeMermaidLabel(symbol.name);
    const stereotype = stereotypeForSymbolKind(symbol.kind);
    const childMethods = methodsByParent.get(symbol.id) ?? [];
    const members = extractClassMembers(symbol, childMethods);

    lines.push(`  class ${classId}["${label}"] {`);
    if (stereotype) {
      lines.push(`    ${stereotype}`);
    }
    lines.push(...members);
    lines.push('  }');

    const file = index.files[symbol.filePath];
    nodeBindings[classId] = {
      label: stripHtmlTags(symbol.name) || symbol.name,
      role: symbol.kind,
      filePaths: [symbol.filePath],
      fanIn: file?.fanIn ?? 0,
      fanOut: file?.fanOut ?? 0,
      findingCount: countFindingsForPaths(index, [symbol.filePath]),
    };
  }

  // Infer inheritance / usage / import relationships between emitted symbols
  const emittedRels = new Set<string>();
  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  for (const source of modelSymbols) {
    const fromId = classIdBySymbolId.get(source.id);
    if (!fromId) continue;
    for (const target of modelSymbols) {
      if (source.id === target.id || target.name.length < 2) continue;
      const toId = classIdBySymbolId.get(target.id);
      if (!toId) continue;
      const key = `${fromId}\0${toId}`;
      if (emittedRels.has(key)) continue;

      const escapedName = escapeRegex(target.name);
      const extendsMatch = new RegExp(`\\b(?:extends|implements)\\s+${escapedName}\\b`).test(
        source.signature,
      );
      if (extendsMatch) {
        emittedRels.add(key);
        lines.push(`  ${fromId} --|> ${toId} : extends`);
        continue;
      }

      const refMatch = new RegExp(`\\b${escapedName}\\b`).test(source.signature);
      if (refMatch) {
        emittedRels.add(key);
        lines.push(`  ${fromId} --> ${toId} : uses`);
      }
    }
  }

  for (const edge of index.edges) {
    const fromSymbols = symbolsByFile.get(edge.fromPath);
    const toSymbols = symbolsByFile.get(edge.toPath);
    if (!fromSymbols || !toSymbols) continue;
    for (const imported of edge.importedSymbols) {
      const target = toSymbols.find((s) => s.name === imported);
      const source = fromSymbols[0];
      if (!target || !source || source.id === target.id) continue;
      const fromId = classIdBySymbolId.get(source.id);
      const toId = classIdBySymbolId.get(target.id);
      if (!fromId || !toId) continue;
      const key = `${fromId}\0${toId}`;
      if (emittedRels.has(key)) continue;
      emittedRels.add(key);
      lines.push(`  ${fromId} ..> ${toId} : imports`);
    }
  }

  return {
    id: `model-${sanitizeNodeId(index.repoId, 'm')}`,
    title: `Data / Type Model — ${index.name}`,
    kind: 'data_model',
    mermaidSource: lines.join('\n'),
    validationStatus: 'ast_fallback',
    repairAttempts: 0,
    nodeBindings,
  };
}

/**
 * Dispatcher building the deterministic AST-grounded DiagramArtifact for any diagram kind.
 */
export function buildAstDiagram(
  index: RepoIndex,
  kind: DiagramArtifact['kind'],
  options?: DiagramGenerationOptions,
): DiagramArtifact {
  switch (kind) {
    case 'system_architecture':
      return generateSystemArchitectureDiagram(index, options?.architecture);
    case 'dependency_graph':
      return generateDependencyGraphDiagram(index, options?.dependency);
    case 'sequence':
      return generateSequenceDiagram(index, options?.sequence);
    case 'data_model':
      return generateDataModelDiagram(index, options?.dataModel);
  }
}
