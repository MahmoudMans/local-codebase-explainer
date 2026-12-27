import { computeReverseBlastRadius, detectCircularCycles } from '@/engine/graph';
import {
  buildImportResolverContext,
  resolveFileImports,
} from '@/engine/parser/importResolver';
import type { ExtractedImport } from '@/engine/parser/types';
import type {
  CircularCycle,
  CodeSymbol,
  DependencyEdge,
  DiffImpactReport,
  IndexedFile,
  RawRepoFile,
  RepoIndex,
} from '@/types';
import {
  parseUnifiedGitDiff,
  type ParsedGitDiffFile,
} from './gitDiffParser';

export interface SymbolDelta {
  symbolId: string;
  filePath: string;
  name: string;
  kind: CodeSymbol['kind'];
  exported: boolean;
  signatureChanged: boolean;
  beforeSignature: string;
  afterSignature: string;
  complexityDelta: number;
}

export interface FileCouplingDelta {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted';
  beforeFanIn: number;
  afterFanIn: number;
  fanInDelta: number;
  beforeFanOut: number;
  afterFanOut: number;
  fanOutDelta: number;
  beforeHubScore: number;
  afterHubScore: number;
  hubScoreDelta: number;
  beforeLoc: number;
  afterLoc: number;
  locDelta: number;
  beforeMaxCC: number;
  afterMaxCC: number;
  ccDelta: number;
}

export interface SnapshotComparisonSummary {
  filesAdded: number;
  filesModified: number;
  filesDeleted: number;
  netLocDelta: number;
  netCycleDelta: number;
}

export interface SnapshotComparisonReport {
  report: DiffImpactReport;
  addedSymbols: CodeSymbol[];
  removedSymbols: CodeSymbol[];
  modifiedSymbols: SymbolDelta[];
  fanInOutShifts: FileCouplingDelta[];
  summary: SnapshotComparisonSummary;
}

const SECURITY_PATH_RE =
  /(?:^|\/)(?:auth|jwt|oauth|crypto|secret|token|security|permission|acl|rbac|session|db|sql|database|payment|billing|middleware)(?:\/|\.|_|-|$)/i;

const TYPE_DECLARATION_KINDS = new Set<CodeSymbol['kind']>([
  'interface',
  'type',
  'enum',
  'struct',
  'table',
]);

const SEVERITY_ORDER: Record<'high' | 'medium' | 'low', number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const MAX_SIGNATURE_HEADER_LINES = 10;
const MAX_LCS_LINES = 1800;

function normalizeSignature(sig: string): string {
  return sig.replace(/\s+/g, ' ').trim();
}

function getFileSymbols(index: RepoIndex, filePath: string): CodeSymbol[] {
  const file = index.files[filePath];
  const list: CodeSymbol[] = [];
  if (file && file.symbolIds.length > 0) {
    for (const id of file.symbolIds) {
      const sym = index.symbols[id];
      if (sym) list.push(sym);
    }
  }
  if (list.length > 0) {
    return list.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
  }
  return Object.values(index.symbols)
    .filter((sym) => sym.filePath === filePath)
    .sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
}

function computeSignatureHeaderEndLine(
  symbol: CodeSymbol,
  fileContent: string | undefined,
  language: string | undefined,
): number {
  if (TYPE_DECLARATION_KINDS.has(symbol.kind)) {
    return symbol.endLine;
  }

  if (!fileContent) {
    return Math.min(symbol.endLine, symbol.startLine + 1);
  }

  const lines = fileContent.split(/\r?\n/);
  const startIdx = Math.max(0, symbol.startLine - 1);
  const maxIdx = Math.min(
    lines.length - 1,
    symbol.endLine - 1,
    startIdx + MAX_SIGNATURE_HEADER_LINES,
  );

  let parenDepth = 0;
  let angleDepth = 0;
  const isPython = language === 'python' || symbol.filePath.endsWith('.py');

  for (let i = startIdx; i <= maxIdx; i += 1) {
    const rawLine = lines[i] ?? '';
    // Strip trailing single-line comments conservatively for brace/colon detection.
    const line = isPython
      ? rawLine.replace(/#.*$/, '')
      : rawLine.replace(/\/\/.*$/, '');

    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      const next = line[c + 1];
      if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (ch === '<' && next !== '=' && next !== ' ') {
        angleDepth += 1;
      } else if (ch === '>' && next !== '=') {
        angleDepth = Math.max(0, angleDepth - 1);
      } else if (parenDepth === 0 && angleDepth === 0) {
        if (isPython && ch === ':') {
          return i + 1;
        }
        if (!isPython && (ch === '{' || (ch === '=' && next === '>'))) {
          return i + 1;
        }
      }
    }
  }

  return Math.min(symbol.endLine, symbol.startLine + 1);
}

function collectTouchedOldLines(diffFile: ParsedGitDiffFile): {
  removedLines: Set<number>;
  insertionAnchors: Set<number>;
  allTouched: Set<number>;
} {
  const removedLines = new Set<number>();
  const insertionAnchors = new Set<number>();
  const allTouched = new Set<number>();

  for (const hunk of diffFile.hunks) {
    for (const removed of hunk.removedLines) {
      removedLines.add(removed.lineNumber);
      allTouched.add(removed.lineNumber);
    }
    for (const added of hunk.addedLines) {
      insertionAnchors.add(added.oldAnchorLine);
      allTouched.add(added.oldAnchorLine);
    }
  }

  return { removedLines, insertionAnchors, allTouched };
}

function isSecuritySensitive(filePath: string): boolean {
  return SECURITY_PATH_RE.test(filePath);
}

function cycleCanonicalKey(cycle: CircularCycle): string {
  const uniqueNodes = Array.from(new Set(cycle.paths)).sort();
  return `${cycle.runtimeCycle ? 'runtime' : 'type'}::${uniqueNodes.join('|')}`;
}

function findNewCircularCycles(
  beforeCycles: readonly CircularCycle[],
  afterCycles: readonly CircularCycle[],
): CircularCycle[] {
  const beforeIds = new Set(beforeCycles.map((c) => c.id));
  const beforeKeys = new Set(beforeCycles.map(cycleCanonicalKey));

  const added: CircularCycle[] = [];
  const seenAdded = new Set<string>();

  for (const cycle of afterCycles) {
    const key = cycleCanonicalKey(cycle);
    if (beforeIds.has(cycle.id) || beforeKeys.has(key) || seenAdded.has(key)) {
      continue;
    }
    seenAdded.add(key);
    added.push(cycle);
  }

  return added;
}

function parseImportNames(clause: string): string[] {
  const cleaned = clause.replace(/\btype\s+/g, '').trim();
  const names: string[] = [];

  const braceMatch = /\{([^}]*)\}/.exec(cleaned);
  if (braceMatch && braceMatch[1]) {
    for (const part of braceMatch[1].split(',')) {
      const token = part.trim().split(/\s+as\s+/)[0]?.trim();
      if (token) names.push(token);
    }
  }

  const withoutBraces = cleaned.replace(/\{[^}]*\}/g, '').replace(/,/g, ' ').trim();
  if (withoutBraces) {
    const nsMatch = /\*\s+as\s+([A-Za-z0-9_$]+)/.exec(withoutBraces);
    if (nsMatch && nsMatch[1]) {
      names.push(nsMatch[1]);
    } else {
      const first = withoutBraces.split(/\s+/)[0]?.trim();
      if (first && first !== '*') names.push(first);
    }
  }

  return names;
}

function extractImportsFromDiffText(
  lines: readonly string[],
  language: string,
): ExtractedImport[] {
  const imports: ExtractedImport[] = [];
  const joined = lines.join('\n');

  if (language === 'python') {
    for (const line of lines) {
      const trimmed = line.trim();
      const fromMatch = /^from\s+(\.*)?([A-Za-z0-9_.]*)\s+import\s+(.+)$/.exec(trimmed);
      if (fromMatch) {
        const dots = fromMatch[1] ?? '';
        const spec = fromMatch[2] ?? '';
        const importedPart = fromMatch[3] ?? '';
        const symbols = importedPart
          .split(',')
          .map((part) => part.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
          .filter((sym) => sym.length > 0 && sym !== '(' && sym !== ')');
        imports.push({
          specifier: spec,
          importedSymbols: symbols,
          isTypeOnly: false,
          isDynamic: false,
          line: 1,
          ...(dots.length > 0 ? { relativeLevel: dots.length } : {}),
        });
        continue;
      }

      const plainMatch = /^import\s+([A-Za-z0-9_.,\s]+)$/.exec(trimmed);
      if (plainMatch && plainMatch[1]) {
        for (const segment of plainMatch[1].split(',')) {
          const mod = segment.trim().split(/\s+as\s+/)[0]?.trim();
          if (mod) {
            imports.push({
              specifier: mod,
              importedSymbols: [],
              isTypeOnly: false,
              isDynamic: false,
              line: 1,
            });
          }
        }
      }
    }
    return imports;
  }

  // TS/JS ES static imports & re-exports (including multi-line blocks reconstructed from hunk lines)
  const staticImportRe =
    /\b(import|export)\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of joined.matchAll(staticImportRe)) {
    const clause = match[3] ?? '';
    const specifier = match[4];
    if (!specifier) continue;
    const isWholeType = Boolean(match[2]);
    const names = parseImportNames(clause);
    const hasOnlyInlineTypes =
      !isWholeType &&
      /\{[^}]*\}/.test(clause) &&
      (() => {
        const inner = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
        const parts = inner
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return parts.length > 0 && parts.every((p) => /^type\s+/.test(p));
      })();
    const hasNonBracedDefaultOrNs = clause.replace(/\{[^}]*\}/g, '').replace(/,/g, '').trim().length > 0;

    imports.push({
      specifier,
      importedSymbols: names,
      isTypeOnly: isWholeType || (hasOnlyInlineTypes && !hasNonBracedDefaultOrNs),
      isDynamic: false,
      line: 1,
    });
  }

  // Side-effect imports: `import './setup';`
  const sideEffectRe = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  for (const match of joined.matchAll(sideEffectRe)) {
    const specifier = match[1];
    if (!specifier) continue;
    imports.push({ specifier, importedSymbols: [], isTypeOnly: false, isDynamic: false, line: 1 });
  }

  // Dynamic import() & CommonJS require()
  const dynamicRe = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of joined.matchAll(dynamicRe)) {
    const specifier = match[1];
    if (!specifier) continue;
    imports.push({ specifier, importedSymbols: [], isTypeOnly: false, isDynamic: true, line: 1 });
  }

  return imports;
}

function guessLanguage(path: string, index: RepoIndex): string {
  const existing = index.files[path];
  if (existing) return existing.language;
  if (path.endsWith('.py')) return 'python';
  if (path.endsWith('.ts') || path.endsWith('.tsx') || path.endsWith('.mts') || path.endsWith('.cts')) {
    return 'typescript';
  }
  return 'javascript';
}

function detectDiffNewCycles(
  diffFiles: readonly ParsedGitDiffFile[],
  index: RepoIndex,
  fileContents: Record<string, string>,
): CircularCycle[] {
  const rawRepoFiles: RawRepoFile[] = [];
  const seenPaths = new Set<string>();

  for (const path of Object.keys(index.files)) {
    seenPaths.add(path);
    const content = fileContents[path] ?? '';
    rawRepoFiles.push({
      path,
      content,
      sizeBytes: content.length,
    });
  }

  for (const diffFile of diffFiles) {
    if (diffFile.changeType === 'deleted') continue;
    if (!seenPaths.has(diffFile.path)) {
      seenPaths.add(diffFile.path);
      rawRepoFiles.push({
        path: diffFile.path,
        content: diffFile.addedLineTexts.join('\n'),
        sizeBytes: diffFile.addedLineTexts.join('\n').length,
      });
    }
  }

  const resolverCtx = buildImportResolverContext(rawRepoFiles);
  const deletedSet = new Set(
    diffFiles.filter((f) => f.changeType === 'deleted').map((f) => f.oldPath),
  );
  const removedEdgeKeys = new Set<string>();
  const addedEdges: DependencyEdge[] = [];

  for (const diffFile of diffFiles) {
    if (diffFile.isBinary || diffFile.changeType === 'deleted') continue;
    const language = guessLanguage(diffFile.path, index);

    if (diffFile.removedLineTexts.length > 0) {
      const removedImports = extractImportsFromDiffText(diffFile.removedLineTexts, language);
      if (removedImports.length > 0) {
        const resolvedRemoved = resolveFileImports(
          diffFile.oldPath,
          language,
          removedImports,
          resolverCtx,
        );
        for (const edge of resolvedRemoved.edges) {
          removedEdgeKeys.add(`${edge.fromPath}\0${edge.toPath}`);
        }
      }
    }

    // Extract imports per hunk so multi-line imports stay grouped accurately.
    for (const hunk of diffFile.hunks) {
      const addedTexts = hunk.addedLines.map((l) => l.text);
      if (addedTexts.length === 0) continue;
      const addedImports = extractImportsFromDiffText(addedTexts, language);
      if (addedImports.length === 0) continue;
      const resolvedAdded = resolveFileImports(
        diffFile.path,
        language,
        addedImports,
        resolverCtx,
      );
      for (const edge of resolvedAdded.edges) {
        addedEdges.push(edge);
      }
    }
  }

  if (addedEdges.length === 0) {
    return [];
  }

  const mergedEdgesMap = new Map<string, DependencyEdge>();
  for (const edge of index.edges) {
    if (deletedSet.has(edge.fromPath) || deletedSet.has(edge.toPath)) continue;
    const key = `${edge.fromPath}\0${edge.toPath}`;
    if (removedEdgeKeys.has(key)) continue;
    mergedEdgesMap.set(key, edge);
  }

  for (const edge of addedEdges) {
    const key = `${edge.fromPath}\0${edge.toPath}`;
    const existing = mergedEdgesMap.get(key);
    if (existing) {
      mergedEdgesMap.set(key, {
        ...existing,
        isTypeOnly: existing.isTypeOnly && edge.isTypeOnly,
        importedSymbols: Array.from(
          new Set([...existing.importedSymbols, ...edge.importedSymbols]),
        ).sort(),
      });
    } else {
      mergedEdgesMap.set(key, edge);
    }
  }

  const allPaths = Array.from(seenPaths).filter((p) => !deletedSet.has(p));
  const merged = detectCircularCycles(allPaths, Array.from(mergedEdgesMap.values()));
  return findNewCircularCycles(index.circularCycles, merged.circularCycles);
}

interface DependentOrigin {
  originPath: string;
  hop: number;
  reason: string;
}

function buildImpactedDependents(
  changedFiles: readonly DiffImpactReport['changedFiles'][number][],
  lookupPathByReportPath: Map<string, string>,
  edges: readonly DependencyEdge[],
  maxDepth = 5,
): DiffImpactReport['impactedDependents'] {
  const changedReportPaths = new Set(changedFiles.map((f) => f.path));
  const changedLookupPaths = new Set(lookupPathByReportPath.values());
  const bestByPath = new Map<string, DependentOrigin>();

  const edgeImportsMap = new Map<string, Set<string>>();
  for (const edge of edges) {
    edgeImportsMap.set(
      `${edge.fromPath}\0${edge.toPath}`,
      new Set(edge.importedSymbols),
    );
  }

  for (const changed of changedFiles) {
    const lookupPath = lookupPathByReportPath.get(changed.path) ?? changed.path;
    const blast = computeReverseBlastRadius(lookupPath, [...edges], maxDepth);
    const sigBreaks = changed.modifiedSymbols.filter((s) => s.exported && s.signatureChanged);
    const exportedMods = changed.modifiedSymbols.filter((s) => s.exported);

    const formatReason = (callerPath: string, hop: number): string => {
      const imported = edgeImportsMap.get(`${callerPath}\0${lookupPath}`);
      const relevantBreaks = imported
        ? sigBreaks.filter((s) => imported.has(s.name))
        : [];
      const chosenBreaks = relevantBreaks.length > 0 ? relevantBreaks : sigBreaks;
      const breakNames = chosenBreaks.slice(0, 3).map((s) => s.name).join(', ');
      const modNames = exportedMods.slice(0, 3).map((s) => s.name).join(', ');

      if (changed.changeType === 'deleted') {
        return hop === 1
          ? `Direct importer of ${changed.path} (file deleted)`
          : `Transitive dependent of ${changed.path} (hop ${hop}, file deleted)`;
      }
      if (chosenBreaks.length > 0) {
        return hop === 1
          ? `Direct importer of ${changed.path} (exported signature changed: ${breakNames})`
          : `Transitive dependent of ${changed.path} (hop ${hop}, exported signature changed: ${breakNames})`;
      }
      if (exportedMods.length > 0) {
        return hop === 1
          ? `Direct importer of ${changed.path} (exported symbol modified: ${modNames})`
          : `Transitive dependent of ${changed.path} (hop ${hop}, exported symbol modified: ${modNames})`;
      }
      return hop === 1
        ? `Direct importer of ${changed.path}`
        : `Transitive dependent of ${changed.path} (hop ${hop})`;
    };

    const consider = (depPath: string, hop: number) => {
      if (changedReportPaths.has(depPath) || changedLookupPaths.has(depPath)) return;
      const prev = bestByPath.get(depPath);
      const reason = formatReason(depPath, hop);
      const nextIsHigherPriority =
        !prev ||
        hop < prev.hop ||
        (hop === prev.hop && reason.includes('signature changed') && !prev.reason.includes('signature changed'));
      if (nextIsHigherPriority) {
        bestByPath.set(depPath, { originPath: changed.path, hop, reason });
      }
    };

    for (const directPath of blast.direct) {
      consider(directPath, 1);
    }
    for (const trans of blast.transitive) {
      consider(trans.path, trans.hop);
    }
  }

  return Array.from(bestByPath.entries())
    .map(([path, meta]) => ({ path, hop: meta.hop, reason: meta.reason }))
    .sort((a, b) => a.hop - b.hop || a.path.localeCompare(b.path));
}

function buildRiskHotspotsAndChecklist(
  changedFiles: readonly DiffImpactReport['changedFiles'][number][],
  lookupPathByReportPath: Map<string, string>,
  index: RepoIndex,
  newCircularCycles: readonly CircularCycle[],
  fallbackIndex?: RepoIndex,
): {
  riskHotspots: DiffImpactReport['riskHotspots'];
  manualReviewChecklist: string[];
} {
  const newCyclePaths = new Set<string>();
  const existingRuntimeCyclePaths = new Set<string>();
  for (const cycle of newCircularCycles) {
    for (const p of cycle.paths) newCyclePaths.add(p);
  }
  for (const cycle of index.circularCycles) {
    if (!cycle.runtimeCycle) continue;
    for (const p of cycle.paths) existingRuntimeCyclePaths.add(p);
  }

  const edgesForBlast = fallbackIndex
    ? mergeUniqueEdges(index.edges, fallbackIndex.edges)
    : index.edges;

  interface ScoredHotspot {
    filePath: string;
    severity: 'high' | 'medium' | 'low';
    reason: string;
    totalCallers: number;
    hubScore: number;
  }

  const scored: ScoredHotspot[] = [];
  const checklist: string[] = [];
  const seenChecklist = new Set<string>();
  const addCheck = (item: string) => {
    const trimmed = item.trim();
    if (!trimmed || seenChecklist.has(trimmed)) return;
    seenChecklist.add(trimmed);
    checklist.push(trimmed);
  };

  for (const changed of changedFiles) {
    const lookupPath = lookupPathByReportPath.get(changed.path) ?? changed.path;
    const fileMeta: IndexedFile | undefined =
      index.files[lookupPath] ?? fallbackIndex?.files[changed.path];
    const hubScore = fileMeta?.hubScore ?? 0;
    const maxCC = fileMeta?.maxFunctionComplexity ?? 0;
    const blast = computeReverseBlastRadius(lookupPath, edgesForBlast, 5);
    const directCallers = blast.direct.length;
    const totalCallers = blast.totalImpacted;
    const exportedSigBreaks = changed.modifiedSymbols.filter(
      (s) => s.exported && s.signatureChanged,
    );
    const isDeleted = changed.changeType === 'deleted';
    const touchesNewCycle = newCyclePaths.has(changed.path) || newCyclePaths.has(lookupPath);
    const touchesRuntimeCycle =
      existingRuntimeCyclePaths.has(changed.path) || existingRuntimeCyclePaths.has(lookupPath);
    const securitySensitive = isSecuritySensitive(changed.path);

    let severity: 'high' | 'medium' | 'low';
    if (
      (isDeleted && totalCallers > 0) ||
      (exportedSigBreaks.length > 0 && (hubScore >= 0.4 || totalCallers >= 2 || securitySensitive)) ||
      touchesNewCycle ||
      (hubScore >= 0.7 && totalCallers >= 1)
    ) {
      severity = 'high';
    } else if (
      exportedSigBreaks.length > 0 ||
      hubScore >= 0.4 ||
      totalCallers >= 2 ||
      touchesRuntimeCycle ||
      securitySensitive ||
      maxCC >= 15
    ) {
      severity = 'medium';
    } else {
      severity = 'low';
    }

    const reasonParts: string[] = [];
    if (isDeleted) {
      reasonParts.push('File deleted');
    }
    if (exportedSigBreaks.length > 0) {
      const names = exportedSigBreaks.slice(0, 3).map((s) => s.name).join(', ');
      reasonParts.push(`Exported signature changed (${names})`);
    }
    if (touchesNewCycle) {
      reasonParts.push('Introduces new circular dependency');
    }
    reasonParts.push(`${directCallers} direct / ${totalCallers} total callers`);
    if (fileMeta) {
      reasonParts.push(`hub ${hubScore.toFixed(2)}`);
    }
    if (maxCC >= 15) {
      reasonParts.push(`high complexity (CC ${maxCC})`);
    }
    if (securitySensitive) {
      reasonParts.push('security-sensitive path');
    }
    if (touchesRuntimeCycle && !touchesNewCycle) {
      reasonParts.push('in existing runtime cycle');
    }

    scored.push({
      filePath: changed.path,
      severity,
      reason: reasonParts.join(' · '),
      totalCallers,
      hubScore,
    });

    // Tailored manual review checklist items
    if (isDeleted && directCallers > 0) {
      addCheck(
        `Remove or redirect ${directCallers} direct import(s) referencing deleted file ${changed.path}.`,
      );
    }
    if (exportedSigBreaks.length > 0) {
      const sigList = exportedSigBreaks.slice(0, 3).map((s) => s.name).join(', ');
      const sampleCallers = blast.direct.slice(0, 3).join(', ');
      addCheck(
        sampleCallers
          ? `Verify all ${directCallers} direct caller(s) of ${changed.path} for updated signature (${sigList}): ${sampleCallers}.`
          : `Audit external consumers of ${changed.path} for updated exported signature (${sigList}).`,
      );
    }
    if (hubScore >= 0.45 && totalCallers >= 2) {
      addCheck(
        `Run regression checks across upstream flows depending on high-centrality hub ${changed.path} (hub ${hubScore.toFixed(2)}, ${totalCallers} total callers).`,
      );
    }
    if (securitySensitive) {
      addCheck(
        `Manually inspect auth boundaries, input validation, and secret hygiene in ${changed.path}.`,
      );
    }
    if (!fileMeta?.isTestFile && !isDeleted && changed.changeType !== 'added') {
      const hasDirectTestImporter = blast.direct.some(
        (p) => index.files[p]?.isTestFile === true || /(?:\.test\.|\.spec\.|__tests__)/i.test(p),
      );
      if (!hasDirectTestImporter && (totalCallers > 0 || exportedSigBreaks.length > 0)) {
        addCheck(
          `Add targeted manual or unit test verification for ${changed.path} (no direct test importer detected).`,
        );
      }
    }
  }

  for (const cycle of newCircularCycles) {
    addCheck(
      `Break newly introduced ${cycle.runtimeCycle ? 'runtime' : 'type-only'} circular cycle (${cycle.paths.join(' -> ')}) via interface extraction or import type.`,
    );
  }

  if (changedFiles.length > 0 && checklist.length === 0) {
    addCheck(
      `Review modified lines in ${changedFiles.length} file(s) and confirm local build/tests pass.`,
    );
  }

  scored.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.totalCallers - a.totalCallers ||
      b.hubScore - a.hubScore ||
      a.filePath.localeCompare(b.filePath),
  );

  return {
    riskHotspots: scored.map(({ filePath, severity, reason }) => ({
      filePath,
      severity,
      reason,
    })),
    manualReviewChecklist: checklist,
  };
}

function mergeUniqueEdges(
  a: readonly DependencyEdge[],
  b: readonly DependencyEdge[],
): DependencyEdge[] {
  const map = new Map<string, DependencyEdge>();
  for (const edge of [...a, ...b]) {
    const key = `${edge.fromPath}\0${edge.toPath}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, edge);
    } else {
      map.set(key, {
        ...prev,
        isTypeOnly: prev.isTypeOnly && edge.isTypeOnly,
        importedSymbols: Array.from(
          new Set([...prev.importedSymbols, ...edge.importedSymbols]),
        ).sort(),
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Analyzes a pasted local `git diff` against the indexed repository strictly
 * offline (zero network traffic, zero repo hooks).
 */
export function analyzeGitDiffImpact(
  rawDiff: string,
  index: RepoIndex,
  fileContents: Record<string, string>,
): DiffImpactReport {
  const parsedFiles = parseUnifiedGitDiff(rawDiff);
  if (parsedFiles.length === 0) {
    return {
      changedFiles: [],
      impactedDependents: [],
      newCircularCycles: [],
      riskHotspots: [],
      manualReviewChecklist: [],
    };
  }

  const changedFiles: DiffImpactReport['changedFiles'] = [];
  const lookupPathByReportPath = new Map<string, string>();

  for (const diffFile of parsedFiles) {
    const lookupPath =
      diffFile.changeType === 'renamed' && index.files[diffFile.oldPath]
        ? diffFile.oldPath
        : diffFile.path;
    lookupPathByReportPath.set(diffFile.path, lookupPath);

    const fileMeta = index.files[lookupPath];
    const symbols = getFileSymbols(index, lookupPath);
    const modifiedSymbols: DiffImpactReport['changedFiles'][number]['modifiedSymbols'] = [];

    if (diffFile.changeType === 'deleted') {
      for (const sym of symbols) {
        modifiedSymbols.push({
          symbolId: sym.id,
          name: sym.name,
          exported: sym.exported,
          signatureChanged: true,
        });
      }
    } else if (!diffFile.isBinary && symbols.length > 0 && diffFile.changeType !== 'added') {
      const { removedLines, insertionAnchors, allTouched } = collectTouchedOldLines(diffFile);
      const sourceText = fileContents[lookupPath];

      for (const sym of symbols) {
        const overlapsRemoved = Array.from(removedLines).some(
          (line) => line >= sym.startLine && line <= sym.endLine,
        );
        const overlapsTouched = Array.from(allTouched).some(
          (line) => line >= sym.startLine && line <= sym.endLine,
        );
        // Handle pure insertions strictly inside a multi-line body (after startLine) or directly on startLine.
        const overlapsBodyInsertion = Array.from(insertionAnchors).some(
          (line) => line >= sym.startLine && line <= sym.endLine,
        );
        if (!overlapsRemoved && !overlapsBodyInsertion && !overlapsTouched) {
          continue;
        }

        const sigEndLine = computeSignatureHeaderEndLine(
          sym,
          sourceText,
          fileMeta?.language,
        );
        const touchesHeaderViaRemoval = Array.from(removedLines).some(
          (line) => line >= sym.startLine && line <= sigEndLine,
        );
        const touchesTypeBody =
          TYPE_DECLARATION_KINDS.has(sym.kind) &&
          Array.from(allTouched).some((line) => line >= sym.startLine && line <= sym.endLine);

        modifiedSymbols.push({
          symbolId: sym.id,
          name: sym.name,
          exported: sym.exported,
          signatureChanged: touchesHeaderViaRemoval || touchesTypeBody,
        });
      }
    }

    changedFiles.push({
      path: diffFile.path,
      changeType: diffFile.changeType,
      linesAdded: diffFile.linesAdded,
      linesRemoved: diffFile.linesRemoved,
      modifiedSymbols,
    });
  }

  const newCircularCycles = detectDiffNewCycles(parsedFiles, index, fileContents);
  const impactedDependents = buildImpactedDependents(
    changedFiles,
    lookupPathByReportPath,
    index.edges,
  );
  const { riskHotspots, manualReviewChecklist } = buildRiskHotspotsAndChecklist(
    changedFiles,
    lookupPathByReportPath,
    index,
    newCircularCycles,
  );

  return {
    changedFiles,
    impactedDependents,
    newCircularCycles,
    riskHotspots,
    manualReviewChecklist,
  };
}

function computeLineAddedRemovedCounts(
  beforeText: string | undefined,
  afterText: string | undefined,
  beforeLineCount: number,
  afterLineCount: number,
): { linesAdded: number; linesRemoved: number } {
  if (beforeText === undefined || afterText === undefined) {
    return {
      linesAdded: Math.max(0, afterLineCount - beforeLineCount),
      linesRemoved: Math.max(0, beforeLineCount - afterLineCount),
    };
  }
  if (beforeText === afterText) {
    return { linesAdded: 0, linesRemoved: 0 };
  }

  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);

  // Fast multiset diff keeps large files strictly O(N).
  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    const counts = new Map<string, number>();
    for (const line of a) {
      counts.set(line, (counts.get(line) ?? 0) + 1);
    }
    let common = 0;
    for (const line of b) {
      const remaining = counts.get(line) ?? 0;
      if (remaining > 0) {
        common += 1;
        counts.set(line, remaining - 1);
      }
    }
    return {
      linesAdded: b.length - common,
      linesRemoved: a.length - common,
    };
  }

  // Trim identical prefix/suffix before running DP LCS.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA -= 1;
    endB -= 1;
  }

  const lenA = endA - start + 1;
  const lenB = endB - start + 1;
  if (lenA <= 0 && lenB <= 0) {
    return { linesAdded: 0, linesRemoved: 0 };
  }
  if (lenA <= 0) return { linesAdded: lenB, linesRemoved: 0 };
  if (lenB <= 0) return { linesAdded: 0, linesRemoved: lenA };

  const prev = new Uint16Array(lenB + 1);
  const curr = new Uint16Array(lenB + 1);
  for (let i = 0; i < lenA; i += 1) {
    const lineA = a[start + i];
    for (let j = 0; j < lenB; j += 1) {
      if (lineA === b[start + j]) {
        curr[j + 1] = (prev[j] ?? 0) + 1;
      } else {
        const up = prev[j + 1] ?? 0;
        const left = curr[j] ?? 0;
        curr[j + 1] = up >= left ? up : left;
      }
    }
    prev.set(curr);
    curr.fill(0);
  }

  const lcsLen = prev[lenB] ?? 0;
  return {
    linesAdded: lenB - lcsLen,
    linesRemoved: lenA - lcsLen,
  };
}

function matchFileSymbols(
  beforeSymbols: readonly CodeSymbol[],
  afterSymbols: readonly CodeSymbol[],
): {
  added: CodeSymbol[];
  removed: CodeSymbol[];
  matched: Array<{ before: CodeSymbol; after: CodeSymbol }>;
} {
  const beforeBuckets = new Map<string, CodeSymbol[]>();
  const afterBuckets = new Map<string, CodeSymbol[]>();

  for (const sym of beforeSymbols) {
    const key = `${sym.kind}::${sym.name}`;
    const list = beforeBuckets.get(key) ?? [];
    list.push(sym);
    beforeBuckets.set(key, list);
  }
  for (const sym of afterSymbols) {
    const key = `${sym.kind}::${sym.name}`;
    const list = afterBuckets.get(key) ?? [];
    list.push(sym);
    afterBuckets.set(key, list);
  }

  const added: CodeSymbol[] = [];
  const removed: CodeSymbol[] = [];
  const matched: Array<{ before: CodeSymbol; after: CodeSymbol }> = [];

  const allKeys = new Set([...beforeBuckets.keys(), ...afterBuckets.keys()]);
  for (const key of Array.from(allKeys).sort()) {
    const bList = beforeBuckets.get(key) ?? [];
    const aList = afterBuckets.get(key) ?? [];
    const pairCount = Math.min(bList.length, aList.length);

    for (let i = 0; i < pairCount; i += 1) {
      const bSym = bList[i];
      const aSym = aList[i];
      if (bSym && aSym) {
        matched.push({ before: bSym, after: aSym });
      }
    }
    for (let i = pairCount; i < bList.length; i += 1) {
      const bSym = bList[i];
      if (bSym) removed.push(bSym);
    }
    for (let i = pairCount; i < aList.length; i += 1) {
      const aSym = aList[i];
      if (aSym) added.push(aSym);
    }
  }

  return { added, removed, matched };
}

/**
 * Compares two indexed repository snapshots (`Before` vs `After`) strictly
 * offline, producing symbol deltas, fan-in/fan-out coupling shifts, newly
 * introduced circular dependencies, and a full `DiffImpactReport`.
 */
export function analyzeSnapshotComparison(
  beforeIndex: RepoIndex,
  afterIndex: RepoIndex,
  beforeContents?: Record<string, string>,
  afterContents?: Record<string, string>,
): SnapshotComparisonReport {
  const allPaths = Array.from(
    new Set([...Object.keys(beforeIndex.files), ...Object.keys(afterIndex.files)]),
  ).sort();

  const addedSymbols: CodeSymbol[] = [];
  const removedSymbols: CodeSymbol[] = [];
  const modifiedSymbols: SymbolDelta[] = [];
  const fanInOutShifts: FileCouplingDelta[] = [];
  const changedFiles: DiffImpactReport['changedFiles'] = [];
  const lookupPathByReportPath = new Map<string, string>();

  let filesAdded = 0;
  let filesModified = 0;
  let filesDeleted = 0;

  for (const filePath of allPaths) {
    const beforeFile = beforeIndex.files[filePath];
    const afterFile = afterIndex.files[filePath];
    const beforeSyms = beforeFile ? getFileSymbols(beforeIndex, filePath) : [];
    const afterSyms = afterFile ? getFileSymbols(afterIndex, filePath) : [];

    if (!beforeFile && afterFile) {
      filesAdded += 1;
      addedSymbols.push(...afterSyms);
      lookupPathByReportPath.set(filePath, filePath);
      changedFiles.push({
        path: filePath,
        changeType: 'added',
        linesAdded: afterFile.lineCount,
        linesRemoved: 0,
        modifiedSymbols: afterSyms.map((sym) => ({
          symbolId: sym.id,
          name: sym.name,
          exported: sym.exported,
          signatureChanged: false,
        })),
      });
      fanInOutShifts.push({
        filePath,
        changeType: 'added',
        beforeFanIn: 0,
        afterFanIn: afterFile.fanIn,
        fanInDelta: afterFile.fanIn,
        beforeFanOut: 0,
        afterFanOut: afterFile.fanOut,
        fanOutDelta: afterFile.fanOut,
        beforeHubScore: 0,
        afterHubScore: afterFile.hubScore,
        hubScoreDelta: afterFile.hubScore,
        beforeLoc: 0,
        afterLoc: afterFile.lineCount,
        locDelta: afterFile.lineCount,
        beforeMaxCC: 0,
        afterMaxCC: afterFile.maxFunctionComplexity,
        ccDelta: afterFile.maxFunctionComplexity,
      });
      continue;
    }

    if (beforeFile && !afterFile) {
      filesDeleted += 1;
      removedSymbols.push(...beforeSyms);
      lookupPathByReportPath.set(filePath, filePath);
      changedFiles.push({
        path: filePath,
        changeType: 'deleted',
        linesAdded: 0,
        linesRemoved: beforeFile.lineCount,
        modifiedSymbols: beforeSyms.map((sym) => ({
          symbolId: sym.id,
          name: sym.name,
          exported: sym.exported,
          signatureChanged: true,
        })),
      });
      fanInOutShifts.push({
        filePath,
        changeType: 'deleted',
        beforeFanIn: beforeFile.fanIn,
        afterFanIn: 0,
        fanInDelta: -beforeFile.fanIn,
        beforeFanOut: beforeFile.fanOut,
        afterFanOut: 0,
        fanOutDelta: -beforeFile.fanOut,
        beforeHubScore: beforeFile.hubScore,
        afterHubScore: 0,
        hubScoreDelta: -beforeFile.hubScore,
        beforeLoc: beforeFile.lineCount,
        afterLoc: 0,
        locDelta: -beforeFile.lineCount,
        beforeMaxCC: beforeFile.maxFunctionComplexity,
        afterMaxCC: 0,
        ccDelta: -beforeFile.maxFunctionComplexity,
      });
      continue;
    }

    if (!beforeFile || !afterFile) continue;

    const { added, removed, matched } = matchFileSymbols(beforeSyms, afterSyms);
    const fileModifiedSyms: DiffImpactReport['changedFiles'][number]['modifiedSymbols'] = [];
    let hasSymbolChange = added.length > 0 || removed.length > 0;

    for (const sym of added) {
      addedSymbols.push(sym);
      fileModifiedSyms.push({
        symbolId: sym.id,
        name: sym.name,
        exported: sym.exported,
        signatureChanged: false,
      });
    }
    for (const sym of removed) {
      removedSymbols.push(sym);
      fileModifiedSyms.push({
        symbolId: sym.id,
        name: sym.name,
        exported: sym.exported,
        signatureChanged: true,
      });
    }
    for (const { before, after } of matched) {
      const sigChanged =
        normalizeSignature(before.signature) !== normalizeSignature(after.signature) ||
        before.exported !== after.exported;
      const ccDelta = after.cyclomaticComplexity - before.cyclomaticComplexity;
      if (sigChanged || ccDelta !== 0) {
        hasSymbolChange = true;
        modifiedSymbols.push({
          symbolId: after.id,
          filePath,
          name: after.name,
          kind: after.kind,
          exported: after.exported || before.exported,
          signatureChanged: sigChanged,
          beforeSignature: before.signature,
          afterSignature: after.signature,
          complexityDelta: ccDelta,
        });
        fileModifiedSyms.push({
          symbolId: after.id,
          name: after.name,
          exported: after.exported || before.exported,
          signatureChanged: sigChanged,
        });
      }
    }

    const beforeText = beforeContents?.[filePath];
    const afterText = afterContents?.[filePath];
    const contentChanged =
      beforeText !== undefined && afterText !== undefined
        ? beforeText !== afterText
        : beforeFile.sha256 !== afterFile.sha256 || beforeFile.lineCount !== afterFile.lineCount;

    if (contentChanged || hasSymbolChange) {
      filesModified += 1;
      lookupPathByReportPath.set(filePath, filePath);
      const { linesAdded, linesRemoved } = computeLineAddedRemovedCounts(
        beforeText,
        afterText,
        beforeFile.lineCount,
        afterFile.lineCount,
      );
      changedFiles.push({
        path: filePath,
        changeType: 'modified',
        linesAdded,
        linesRemoved,
        modifiedSymbols: fileModifiedSyms,
      });
    }

    const fanInDelta = afterFile.fanIn - beforeFile.fanIn;
    const fanOutDelta = afterFile.fanOut - beforeFile.fanOut;
    const hubScoreDelta = Number((afterFile.hubScore - beforeFile.hubScore).toFixed(4));
    const locDelta = afterFile.lineCount - beforeFile.lineCount;
    const ccDelta = afterFile.maxFunctionComplexity - beforeFile.maxFunctionComplexity;

    if (
      fanInDelta !== 0 ||
      fanOutDelta !== 0 ||
      Math.abs(hubScoreDelta) >= 0.001 ||
      locDelta !== 0 ||
      ccDelta !== 0
    ) {
      fanInOutShifts.push({
        filePath,
        changeType: 'modified',
        beforeFanIn: beforeFile.fanIn,
        afterFanIn: afterFile.fanIn,
        fanInDelta,
        beforeFanOut: beforeFile.fanOut,
        afterFanOut: afterFile.fanOut,
        fanOutDelta,
        beforeHubScore: beforeFile.hubScore,
        afterHubScore: afterFile.hubScore,
        hubScoreDelta,
        beforeLoc: beforeFile.lineCount,
        afterLoc: afterFile.lineCount,
        locDelta,
        beforeMaxCC: beforeFile.maxFunctionComplexity,
        afterMaxCC: afterFile.maxFunctionComplexity,
        ccDelta,
      });
    }
  }

  fanInOutShifts.sort(
    (a, b) =>
      Math.abs(b.fanInDelta) +
        Math.abs(b.fanOutDelta) -
        (Math.abs(a.fanInDelta) + Math.abs(a.fanOutDelta)) ||
      Math.abs(b.ccDelta) - Math.abs(a.ccDelta) ||
      Math.abs(b.hubScoreDelta) - Math.abs(a.hubScoreDelta) ||
      a.filePath.localeCompare(b.filePath),
  );

  const newCircularCycles = findNewCircularCycles(
    beforeIndex.circularCycles,
    afterIndex.circularCycles,
  );
  const mergedEdges = mergeUniqueEdges(beforeIndex.edges, afterIndex.edges);
  const impactedDependents = buildImpactedDependents(
    changedFiles,
    lookupPathByReportPath,
    mergedEdges,
  );
  const { riskHotspots, manualReviewChecklist } = buildRiskHotspotsAndChecklist(
    changedFiles,
    lookupPathByReportPath,
    afterIndex,
    newCircularCycles,
    beforeIndex,
  );

  return {
    report: {
      changedFiles,
      impactedDependents,
      newCircularCycles,
      riskHotspots,
      manualReviewChecklist,
    },
    addedSymbols,
    removedSymbols,
    modifiedSymbols,
    fanInOutShifts,
    summary: {
      filesAdded,
      filesModified,
      filesDeleted,
      netLocDelta: afterIndex.totalLines - beforeIndex.totalLines,
      netCycleDelta: afterIndex.circularCycles.length - beforeIndex.circularCycles.length,
    },
  };
}

function proposeSignatureMutation(line: string, language: string): string {
  if (language === 'python') {
    const closeParen = line.indexOf(')');
    if (closeParen !== -1) {
      const before = line.slice(0, closeParen).trimEnd();
      const param = before.endsWith('(') ? 'strict: bool = True' : ', strict: bool = True';
      return `${before}${param}${line.slice(closeParen)}`;
    }
    return `${line}  # signature updated`;
  }

  // TypeScript / JavaScript: inject an optional parameter into the parameter list.
  const openParen = line.indexOf('(');
  const closeParen = openParen !== -1 ? line.indexOf(')', openParen + 1) : -1;
  if (openParen !== -1 && closeParen !== -1) {
    const inside = line.slice(openParen + 1, closeParen).trim();
    const extra = language === 'typescript' ? 'options?: { strict?: boolean }' : 'options = {}';
    const nextInside = inside.length > 0 ? `${inside}, ${extra}` : extra;
    return `${line.slice(0, openParen + 1)}${nextInside}${line.slice(closeParen)}`;
  }

  return `${line} // updated signature`;
}

/**
 * Generates a realistic local sample `git diff` targeting a high-fanIn exported
 * function in the currently loaded repository so users can try Manual Diff
 * Impact in a single click.
 */
export function buildSampleGitDiffForRepo(
  index: RepoIndex,
  fileContents: Record<string, string>,
): string {
  let best: {
    filePath: string;
    language: string;
    symbol: CodeSymbol;
    score: number;
  } | null = null;

  for (const file of Object.values(index.files)) {
    if (file.isTestFile) continue;
    const content = fileContents[file.path];
    if (!content) continue;
    const symbols = getFileSymbols(index, file.path).filter(
      (s) => s.exported && (s.kind === 'function' || s.kind === 'method'),
    );
    if (symbols.length === 0) continue;

    const directCallers = computeReverseBlastRadius(file.path, index.edges, 1).direct.length;
    const score =
      directCallers * 10 +
      file.hubScore * 10 +
      (isSecuritySensitive(file.path) ? 6 : 0) +
      (symbols.some((s) => s.name.toLowerCase().includes('verify')) ? 4 : 0);

    const chosenSymbol =
      symbols.find((s) => s.name.toLowerCase().includes('verify')) ??
      symbols.find((s) => s.kind === 'function') ??
      symbols[0];
    if (!chosenSymbol) continue;

    if (!best || score > best.score || (score === best.score && file.path < best.filePath)) {
      best = {
        filePath: file.path,
        language: file.language,
        symbol: chosenSymbol,
        score,
      };
    }
  }

  if (!best) {
    return '';
  }

  const content = fileContents[best.filePath] ?? '';
  const lines = content.split(/\r?\n/);
  const targetIdx = Math.max(0, Math.min(lines.length - 1, best.symbol.startLine - 1));
  const originalLine = lines[targetIdx] ?? best.symbol.signature;
  const mutatedLine = proposeSignatureMutation(originalLine, best.language);

  const prevLine = targetIdx > 0 ? lines[targetIdx - 1] : undefined;
  const nextLine = targetIdx + 1 < lines.length ? lines[targetIdx + 1] : undefined;
  const hunkStart = targetIdx > 0 ? targetIdx : targetIdx + 1;
  const hunkCount = (prevLine !== undefined ? 1 : 0) + 1 + (nextLine !== undefined ? 1 : 0);

  return [
    `diff --git a/${best.filePath} b/${best.filePath}`,
    'index 1a2b3c4..5d6e7f8 100644',
    `--- a/${best.filePath}`,
    `+++ b/${best.filePath}`,
    `@@ -${hunkStart},${hunkCount} +${hunkStart},${hunkCount} @@`,
    ...(prevLine !== undefined ? [` ${prevLine}`] : []),
    `-${originalLine}`,
    `+${mutatedLine}`,
    ...(nextLine !== undefined ? [` ${nextLine}`] : []),
  ].join('\n');
}
