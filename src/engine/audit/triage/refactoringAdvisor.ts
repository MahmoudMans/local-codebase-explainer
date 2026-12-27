import type {
  CodeSymbol,
  DependencyEdge,
  IndexedFile,
  PreScanFinding,
  RepoIndex,
} from '@/types';
import { computeReverseBlastRadius } from '@/engine/graph';
import type {
  CycleBreakerAdvice,
  GodFileSplitAdvice,
  ProposedSplitModule,
  RefactoringRoadmapItem,
  RefactoringTier,
} from './types';

const TYPE_KINDS = new Set<CodeSymbol['kind']>(['interface', 'type', 'enum', 'struct']);

const TIER_ORDER: Record<RefactoringTier, number> = {
  quick_win: 0,
  targeted_split: 1,
  structural: 2,
};

const SEVERITY_BONUS: Record<PreScanFinding['severity'], number> = {
  critical: 25,
  high: 18,
  medium: 10,
  low: 4,
  info: 1,
};

function getExtension(filePath: string): string {
  const base = filePath.split('/').pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '.ts' : base.slice(dotIdx);
}

function getStem(filePath: string): string {
  const base = filePath.split('/').pop() ?? 'module';
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? base : base.slice(0, dotIdx);
}

function getDir(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function computeRelativeImportPath(fromPath: string, targetPath: string): string {
  const fromDir = getDir(fromPath);
  const fromParts = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const targetWithoutExt = targetPath.replace(/\.[^.]+$/, '');
  const targetParts = targetWithoutExt.split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < targetParts.length &&
    fromParts[common] === targetParts[common]
  ) {
    common += 1;
  }

  const upCount = fromParts.length - common;
  const downParts = targetParts.slice(common);
  const prefix = upCount === 0 ? './' : '../'.repeat(upCount);
  return `${prefix}${downParts.join('/')}`;
}

function buildCommonRoot(paths: readonly string[]): string {
  const dirs = paths.map((p) => {
    const d = getDir(p);
    return d ? d.split('/') : [];
  });
  const first = dirs[0];
  if (!first || first.length === 0) {
    return 'shared';
  }
  const common: string[] = [];
  for (let i = 0; i < first.length; i += 1) {
    const seg = first[i];
    if (seg && dirs.every((d) => d[i] === seg)) {
      common.push(seg);
    } else {
      break;
    }
  }
  return common.length > 0 ? `${common.join('/')}/shared` : 'shared';
}

function normalizeCycleEdges(
  paths: readonly string[],
  allEdges: readonly DependencyEdge[],
): DependencyEdge[] {
  if (paths.length < 2) {
    return [];
  }
  const edgeLookup = new Map<string, DependencyEdge>();
  for (const edge of allEdges) {
    edgeLookup.set(`${edge.fromPath}\0${edge.toPath}`, edge);
  }

  const closedPaths =
    paths[0] === paths[paths.length - 1] ? paths : [...paths, paths[0] ?? ''];
  const result: DependencyEdge[] = [];

  for (let i = 0; i < closedPaths.length - 1; i += 1) {
    const fromPath = closedPaths[i];
    const toPath = closedPaths[i + 1];
    if (!fromPath || !toPath || fromPath === toPath) continue;
    const found = edgeLookup.get(`${fromPath}\0${toPath}`);
    result.push(
      found ?? {
        fromPath,
        toPath,
        importedSymbols: [],
        isTypeOnly: false,
        isCircularMember: true,
      },
    );
  }

  return result;
}

function scoreEdgeStrength(edge: DependencyEdge, index: RepoIndex): number {
  const targetFanIn = index.files[edge.toPath]?.fanIn ?? 0;
  const symbolCount = Math.max(1, edge.importedSymbols.length);
  const typeDiscount = edge.isTypeOnly ? -20 : 0;
  return symbolCount * 10 + targetFanIn * 2 + typeDiscount;
}

function pickSymbolsToExtract(
  edge: DependencyEdge,
  cyclePaths: readonly string[],
  index: RepoIndex,
): string[] {
  const cycleSet = new Set(cyclePaths);
  const typeSymbolsInCycle = Object.values(index.symbols).filter(
    (sym) => cycleSet.has(sym.filePath) && sym.exported && TYPE_KINDS.has(sym.kind),
  );

  const importedSet = new Set(edge.importedSymbols);
  const matchingImported = [...importedSet].filter((name) => name.trim().length > 0);
  if (matchingImported.length > 0) {
    const importedTypes = typeSymbolsInCycle
      .filter((sym) => importedSet.has(sym.name))
      .map((sym) => sym.name);
    if (importedTypes.length > 0) {
      return [...new Set([...importedTypes, ...matchingImported])];
    }
    return matchingImported;
  }

  const targetTypes = typeSymbolsInCycle
    .filter((sym) => sym.filePath === edge.toPath)
    .map((sym) => sym.name);
  if (targetTypes.length > 0) {
    return [...new Set(targetTypes)];
  }

  const fallbackExports = index.files[edge.toPath]?.exportNames ?? [];
  return fallbackExports.slice(0, 4);
}

function buildCycleBreakPatchDiff(
  weakestEdge: DependencyEdge,
  neutralModulePath: string,
  extractedSymbols: readonly string[],
  fileContents: Record<string, string>,
): string {
  const symbolsList =
    extractedSymbols.length > 0 ? extractedSymbols.join(', ') : 'SharedContract';
  const fromContent = fileContents[weakestEdge.fromPath];
  const fromLines = fromContent ? fromContent.split(/\r?\n/) : [];
  const toStem = getStem(weakestEdge.toPath);

  let importLineIdx = fromLines.findIndex(
    (line) =>
      /\b(?:import|from|require)\b/.test(line) &&
      (line.includes(toStem) ||
        extractedSymbols.some((sym) => line.includes(sym))),
  );
  if (importLineIdx === -1) {
    importLineIdx = 0;
  }
  const originalLine =
    fromLines[importLineIdx] ??
    `import { ${symbolsList} } from './${toStem}';`;
  const relativeNeutral = computeRelativeImportPath(weakestEdge.fromPath, neutralModulePath);
  const replacementLine = `import type { ${symbolsList} } from '${relativeNeutral}';`;
  const lineNo = importLineIdx + 1;

  return [
    `--- a/${weakestEdge.fromPath}`,
    `+++ b/${weakestEdge.fromPath}`,
    `@@ -${lineNo},1 +${lineNo},1 @@`,
    `-${originalLine}`,
    `+${replacementLine}`,
    `--- /dev/null`,
    `+++ b/${neutralModulePath}`,
    `@@ -0,0 +1,${Math.max(1, extractedSymbols.length)} @@`,
    ...(extractedSymbols.length > 0
      ? extractedSymbols.map((sym) => `+export interface ${sym} { /* moved from ${weakestEdge.toPath} */ }`)
      : [`+export interface SharedContract { /* extracted shared interface */ }`]),
  ].join('\n');
}

/**
 * Analyzes every runtime `CircularCycle`, picks the weakest coupling edge to sever,
 * proposes extracting shared contracts/types into a neutral module citing exact symbols,
 * and builds a read-only unified patch diff preview.
 */
export function analyzeCycleBreakers(
  index: RepoIndex,
  fileContents: Record<string, string>,
): CycleBreakerAdvice[] {
  const runtimeCycles = index.circularCycles.filter((cycle) => cycle.runtimeCycle);

  const advice: CycleBreakerAdvice[] = [];

  for (const cycle of runtimeCycles) {
    const edges = normalizeCycleEdges(cycle.paths, index.edges);
    if (edges.length === 0) continue;

    let weakestEdge = edges[0];
    let lowestScore = weakestEdge ? scoreEdgeStrength(weakestEdge, index) : Number.POSITIVE_INFINITY;
    for (let i = 1; i < edges.length; i += 1) {
      const candidate = edges[i];
      if (!candidate) continue;
      const score = scoreEdgeStrength(candidate, index);
      if (score < lowestScore) {
        lowestScore = score;
        weakestEdge = candidate;
      }
    }
    if (!weakestEdge) continue;

    const extractedSymbols = pickSymbolsToExtract(weakestEdge, cycle.paths, index);
    const ext = getExtension(weakestEdge.toPath);
    const stem = getStem(weakestEdge.toPath);
    const sharedDir = buildCommonRoot(cycle.paths);
    const neutralModulePath = `${sharedDir}/${stem}-contracts${ext}`;

    const hubScore = Math.max(
      ...cycle.paths.map((p) => index.files[p]?.hubScore ?? 0),
      0,
    );
    const blastRadius = computeReverseBlastRadius(
      weakestEdge.toPath,
      index.edges,
      5,
    ).totalImpacted;

    const loopText = cycle.paths.join(' -> ');
    const symbolsLabel =
      extractedSymbols.length > 0 ? extractedSymbols.join(', ') : 'shared contracts';

    advice.push({
      cycleId: cycle.id,
      cyclePaths: [...cycle.paths],
      weakestEdge,
      neutralModulePath,
      extractedSymbols,
      rationale: `Break runtime loop (${loopText}) at weakest edge ${weakestEdge.fromPath} -> ${weakestEdge.toPath} (${Math.max(0, weakestEdge.importedSymbols.length)} symbol(s), fanIn=${index.files[weakestEdge.toPath]?.fanIn ?? 0}) by moving ${symbolsLabel} into ${neutralModulePath}.`,
      suggestedPatchDiff: buildCycleBreakPatchDiff(
        weakestEdge,
        neutralModulePath,
        extractedSymbols,
        fileContents,
      ),
      hubScore,
      blastRadius,
    });
  }

  advice.sort((a, b) => {
    if (b.blastRadius !== a.blastRadius) return b.blastRadius - a.blastRadius;
    return b.hubScore - a.hubScore;
  });

  return advice;
}

function tokenizeIdentifier(name: string): string[] {
  const splitCamel = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return splitCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
}

function isGodFileCandidate(file: IndexedFile): boolean {
  if (file.isTestFile || file.path.endsWith('.d.ts')) {
    return false;
  }
  return (
    file.lineCount >= 600 ||
    file.exportNames.length > 20 ||
    (file.maxFunctionComplexity >= 15 && file.fanOut >= 4)
  );
}

function clusterExportsForSplit(
  file: IndexedFile,
  fileSymbols: readonly CodeSymbol[],
): ProposedSplitModule[] {
  const dir = getDir(file.path);
  const stem = getStem(file.path);
  const ext = getExtension(file.path);
  const prefix = dir ? `${dir}/${stem}` : stem;

  const typeGroup: string[] = [];
  const remaining: string[] = [];
  const symbolByName = new Map<string, CodeSymbol>();

  for (const sym of fileSymbols) {
    if (sym.exported) {
      symbolByName.set(sym.name, sym);
    }
  }

  const exportedNames =
    file.exportNames.length > 0
      ? [...new Set(file.exportNames)]
      : fileSymbols.filter((s) => s.exported).map((s) => s.name);

  for (const name of exportedNames) {
    const sym = symbolByName.get(name);
    if (sym && TYPE_KINDS.has(sym.kind)) {
      typeGroup.push(name);
    } else {
      remaining.push(name);
    }
  }

  const groups = new Map<string, string[]>();
  for (const name of remaining) {
    const tokens = tokenizeIdentifier(name);
    const key = tokens[0] ?? 'core';
    const existing = groups.get(key);
    if (existing) {
      existing.push(name);
    } else {
      groups.set(key, [name]);
    }
  }

  // Merge singleton groups into a shared misc/helpers group if many tiny buckets exist
  const finalBuckets: Array<{ label: string; symbols: string[]; rationale: string }> = [];

  if (typeGroup.length > 0) {
    finalBuckets.push({
      label: 'types',
      symbols: typeGroup.sort(),
      rationale: `Extract ${typeGroup.length} exported type/interface definition(s) so callers depend on stable contracts.`,
    });
  }

  const singletons: string[] = [];
  for (const [label, syms] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (syms.length >= 2 || groups.size <= 3) {
      finalBuckets.push({
        label,
        symbols: syms.sort(),
        rationale: `Cohesive "${label}" domain cluster (${syms.length} exported symbol(s)).`,
      });
    } else {
      singletons.push(...syms);
    }
  }

  if (singletons.length > 0) {
    finalBuckets.push({
      label: 'helpers',
      symbols: singletons.sort(),
      rationale: `Supporting utility exports (${singletons.length} symbol(s)).`,
    });
  }

  // If still only 1 group with >= 2 symbols, split in half for actionable guidance
  if (finalBuckets.length === 1 && finalBuckets[0] && finalBuckets[0].symbols.length >= 2) {
    const all = finalBuckets[0].symbols;
    const mid = Math.ceil(all.length / 2);
    return [
      {
        targetPath: `${prefix}.core${ext}`,
        groupLabel: 'core',
        symbols: all.slice(0, mid),
        rationale: 'Primary responsibility exports kept in core module.',
      },
      {
        targetPath: `${prefix}.helpers${ext}`,
        groupLabel: 'helpers',
        symbols: all.slice(mid),
        rationale: 'Secondary exports separated to reduce coupling.',
      },
    ];
  }

  return finalBuckets.slice(0, 5).map((bucket) => ({
    targetPath: `${prefix}.${bucket.label}${ext}`,
    groupLabel: bucket.label,
    symbols: bucket.symbols,
    rationale: bucket.rationale,
  }));
}

/**
 * Identifies oversized or high-coupling God files (`lineCount >= 600`,
 * `exportNames.length > 20`, or high complexity + fan-out hotspots) and
 * proposes cohesive module splits citing exact symbol names.
 */
export function analyzeGodFileSplits(index: RepoIndex): GodFileSplitAdvice[] {
  const symbolsByFile = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const list = symbolsByFile.get(sym.filePath);
    if (list) {
      list.push(sym);
    } else {
      symbolsByFile.set(sym.filePath, [sym]);
    }
  }

  const results: GodFileSplitAdvice[] = [];

  for (const file of Object.values(index.files)) {
    if (!isGodFileCandidate(file)) {
      continue;
    }

    const reasons: string[] = [];
    if (file.lineCount >= 600) {
      reasons.push(`${file.lineCount} lines (>= 600 threshold)`);
    }
    if (file.exportNames.length > 20) {
      reasons.push(`${file.exportNames.length} exports (> 20 threshold)`);
    }
    if (file.maxFunctionComplexity >= 15 && file.fanOut >= 4) {
      reasons.push(`Complexity CC=${file.maxFunctionComplexity} with fanOut=${file.fanOut}`);
    }

    const fileSymbols = symbolsByFile.get(file.path) ?? [];
    const proposedModules = clusterExportsForSplit(file, fileSymbols);
    const blastRadius = computeReverseBlastRadius(file.path, index.edges, 5).totalImpacted;

    results.push({
      filePath: file.path,
      lineCount: file.lineCount,
      exportCount: file.exportNames.length,
      fanIn: file.fanIn,
      fanOut: file.fanOut,
      hubScore: file.hubScore,
      maxFunctionComplexity: file.maxFunctionComplexity,
      blastRadius,
      reasons,
      proposedModules,
    });
  }

  results.sort((a, b) => {
    if (b.hubScore !== a.hubScore) return b.hubScore - a.hubScore;
    if (b.blastRadius !== a.blastRadius) return b.blastRadius - a.blastRadius;
    return b.lineCount - a.lineCount;
  });

  return results;
}

function classifyFindingTier(finding: PreScanFinding): RefactoringTier | null {
  if (finding.triageStatus === 'false_positive' || finding.userState === 'dismissed') {
    return null;
  }
  if (finding.ruleId === 'ARCH-001' || finding.ruleId === 'ARCH-002') {
    // Covered structurally by cycle-breaker and god-file split advisors
    return null;
  }
  if (finding.ruleId === 'ARCH-003') {
    return 'targeted_split';
  }
  return 'quick_win';
}

function computeImpactScore(
  hubScore: number,
  blastRadius: number,
  bonus: number,
): number {
  return Math.round((hubScore * 60 + Math.min(blastRadius, 20) * 2 + bonus) * 10) / 10;
}

/**
 * Compiles an actionable refactoring roadmap ordered across tiers
 * (`quick_win` -> `targeted_split` -> `structural`), prioritized within each
 * tier by hub centrality and reverse-BFS blast radius.
 */
export function buildRefactoringRoadmap(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
  fileContents: Record<string, string>,
): RefactoringRoadmapItem[] {
  const items: RefactoringRoadmapItem[] = [];

  for (const finding of findings) {
    const tier = classifyFindingTier(finding);
    if (!tier) continue;

    const file = index.files[finding.filePath];
    const hubScore = file?.hubScore ?? 0;
    const blastRadius = computeReverseBlastRadius(finding.filePath, index.edges, 5).totalImpacted;
    const symbolName = finding.symbolId ? index.symbols[finding.symbolId]?.name : undefined;

    items.push({
      id: `finding:${finding.id}`,
      tier,
      effort: tier === 'quick_win' ? 'low' : 'medium',
      title: `${finding.ruleId}: ${finding.message}`,
      summary: `${finding.filePath}:L${finding.startLine}-L${finding.endLine}${
        finding.triageStatus === 'confirmed' ? ' (LLM-Confirmed)' : ' (Deterministic Pre-Scan)'
      }`,
      filePaths: [finding.filePath],
      symbolNames: symbolName ? [symbolName] : [],
      ruleId: finding.ruleId,
      hubScore,
      blastRadius,
      impactScore: computeImpactScore(hubScore, blastRadius, SEVERITY_BONUS[finding.severity]),
      ...(finding.suggestedPatchDiff ? { suggestedPatchDiff: finding.suggestedPatchDiff } : {}),
    });
  }

  for (const split of analyzeGodFileSplits(index)) {
    const allSymbols = split.proposedModules.flatMap((m) => m.symbols);
    items.push({
      id: `split:${split.filePath}`,
      tier: 'targeted_split',
      effort: 'medium',
      title: `Split oversized module ${split.filePath}`,
      summary: `${split.reasons.join(' · ')} -> ${split.proposedModules.length} cohesive modules`,
      filePaths: [split.filePath, ...split.proposedModules.map((m) => m.targetPath)],
      symbolNames: allSymbols,
      ruleId: 'ARCH-002',
      hubScore: split.hubScore,
      blastRadius: split.blastRadius,
      impactScore: computeImpactScore(split.hubScore, split.blastRadius, 16),
    });
  }

  for (const cycle of analyzeCycleBreakers(index, fileContents)) {
    items.push({
      id: `cycle:${cycle.cycleId}`,
      tier: 'structural',
      effort: 'high',
      title: `Break runtime cycle (${cycle.cyclePaths.join(' -> ')})`,
      summary: `Sever ${cycle.weakestEdge.fromPath} -> ${cycle.weakestEdge.toPath} via ${cycle.neutralModulePath}`,
      filePaths: [...new Set(cycle.cyclePaths)],
      symbolNames: cycle.extractedSymbols,
      ruleId: 'ARCH-001',
      hubScore: cycle.hubScore,
      blastRadius: cycle.blastRadius,
      impactScore: computeImpactScore(cycle.hubScore, cycle.blastRadius, 22),
      suggestedPatchDiff: cycle.suggestedPatchDiff,
    });
  }

  items.sort((a, b) => {
    const tierDiff = TIER_ORDER[a.tier] - TIER_ORDER[b.tier];
    if (tierDiff !== 0) return tierDiff;
    if (b.impactScore !== a.impactScore) return b.impactScore - a.impactScore;
    if (b.blastRadius !== a.blastRadius) return b.blastRadius - a.blastRadius;
    return b.hubScore - a.hubScore;
  });

  return items;
}
