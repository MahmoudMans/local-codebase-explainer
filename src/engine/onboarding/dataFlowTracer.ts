import type { CodeSymbol, DependencyEdge, IndexedFile, RepoIndex } from '@/types';

export type TraceableEntryKind = 'route' | 'entry_function' | 'high_fanout_handler';

export interface TraceableEntryPoint {
  id: string;
  filePath: string;
  symbolId?: string;
  symbolName: string;
  label: string;
  kind: TraceableEntryKind;
  startLine: number;
  endLine: number;
  fanOut: number;
  signature?: string;
}

export type DataFlowStepKind = 'entry' | 'internal_call' | 'storage' | 'external';

export interface DataFlowStep {
  stepNumber: number;
  fromFile: string;
  toFile: string;
  symbolName: string;
  filePath: string;
  startLine: number;
  endLine: number;
  snippetLines: string[];
  kind: DataFlowStepKind;
  summary: string;
  cycleDetected?: boolean;
  externalTarget?: string;
}

export interface DataFlowCycleEdge {
  fromFile: string;
  toFile: string;
  symbolName: string;
}

export interface DataFlowTrace {
  entryFilePath: string;
  entrySymbolId?: string;
  entrySymbolName: string;
  maxDepth: number;
  steps: DataFlowStep[];
  visitedFiles: string[];
  externalBoundaries: string[];
  storageBoundaries: string[];
  cycleEdges: DataFlowCycleEdge[];
  truncatedByDepth: boolean;
  sequenceDiagramMermaid: string;
}

export interface TraceDataFlowInput {
  filePath: string;
  symbolId?: string;
  maxDepth?: number;
}

const ROUTE_DIR_PATTERN = /(?:^|\/)(?:routes?|handlers?|controllers?|api|endpoints?)(?:\/|$)/i;
const STORAGE_PATH_PATTERN =
  /(?:^|\/)(?:db|database|storage|store|repo|repository|repositories|queries|prisma|migrations|sql|cache|redis)(?:\/|\.|_|$)/i;
const SQL_PATTERN = /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}\b(?:FROM|INTO|SET)\b/i;

const MAX_TRACE_STEPS = 40;
const MAX_SNIPPET_LINES = 12;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getBasename(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] ?? filePath;
}

function clampLineBounds(
  startLine: number,
  endLine: number,
  maxLine: number,
): { startLine: number; endLine: number } {
  const safeMax = Math.max(1, maxLine);
  const start = Math.max(1, Math.min(safeMax, Math.floor(startLine)));
  const end = Math.max(start, Math.min(safeMax, Math.floor(endLine)));
  return { startLine: start, endLine: end };
}

function sliceSnippetLines(
  content: string | undefined,
  startLine: number,
  endLine: number,
): string[] {
  if (!content) return [];
  const lines = content.split('\n');
  const from = Math.max(0, startLine - 1);
  const to = Math.min(lines.length, Math.min(endLine, startLine + MAX_SNIPPET_LINES - 1));
  return lines.slice(from, to);
}

function sanitizeMermaidText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/["'`]/g, '')
    .replace(/[;]/g, ',')
    .replace(/%%/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildParticipantLabel(target: string): string {
  if (target.startsWith('external:')) {
    return sanitizeMermaidText(`ext ${target.slice('external:'.length)}`);
  }
  const parts = target.split('/');
  const label = parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : target;
  return sanitizeMermaidText(label || 'module');
}

function isStorageBoundary(
  filePath: string,
  symbol: CodeSymbol | undefined,
  content: string | undefined,
): boolean {
  if (symbol?.kind === 'table') return true;
  if (STORAGE_PATH_PATTERN.test(filePath)) return true;
  if (content && symbol) {
    const body = sliceSnippetLines(content, symbol.startLine, symbol.endLine).join('\n');
    if (SQL_PATTERN.test(body)) return true;
  }
  return false;
}

function findEntrySymbol(
  symbols: readonly CodeSymbol[],
  requestedSymbolId?: string,
): CodeSymbol | undefined {
  if (requestedSymbolId) {
    const exact = symbols.find((s) => s.id === requestedSymbolId);
    if (exact) return exact;
  }
  const routes = symbols.filter((s) => s.kind === 'route');
  if (routes[0]) return routes[0];
  const exportedFns = symbols.filter(
    (s) => s.exported && (s.kind === 'function' || s.kind === 'method' || s.kind === 'component'),
  );
  if (exportedFns.length > 0) {
    return [...exportedFns].sort((a, b) => a.startLine - b.startLine)[0];
  }
  return [...symbols].sort((a, b) => a.startLine - b.startLine)[0];
}

interface DetectedCall {
  line: number;
  targetFile: string;
  targetSymbol: CodeSymbol | undefined;
  symbolName: string;
  isExternal: boolean;
}

function extractBodyRange(
  callerContent: string | undefined,
  callerSymbol: CodeSymbol | undefined,
  fileLineCount: number,
): { startLine: number; endLine: number; text: string } {
  if (!callerContent) {
    return { startLine: 1, endLine: Math.max(1, fileLineCount), text: '' };
  }
  const lines = callerContent.split('\n');
  const startLine = callerSymbol ? Math.max(1, callerSymbol.startLine) : 1;
  const endLine = callerSymbol ? Math.min(lines.length, callerSymbol.endLine) : lines.length;
  return {
    startLine,
    endLine: Math.max(startLine, endLine),
    text: lines.slice(startLine - 1, endLine).join('\n'),
  };
}

function detectCallsInBody(
  callerFile: IndexedFile,
  callerSymbol: CodeSymbol | undefined,
  callerContent: string | undefined,
  outgoingEdges: readonly DependencyEdge[],
  symbolsByFile: ReadonlyMap<string, CodeSymbol[]>,
  externalDeps: ReadonlySet<string>,
): DetectedCall[] {
  const { startLine, text } = extractBodyRange(callerContent, callerSymbol, callerFile.lineCount);
  const bodyLines = text ? text.split('\n') : [];
  const calls: DetectedCall[] = [];
  const seenKeys = new Set<string>();

  for (const edge of outgoingEdges) {
    if (edge.isTypeOnly) continue;
    const targetSymbols = (symbolsByFile.get(edge.toPath) ?? []).filter(
      (s) => s.kind !== 'interface' && s.kind !== 'type',
    );

    const candidateNames = new Set<string>();
    for (const imported of edge.importedSymbols) {
      if (imported && imported !== '*' && imported !== 'default') {
        candidateNames.add(imported);
      }
    }
    for (const sym of targetSymbols) {
      if (sym.exported) {
        candidateNames.add(sym.name);
      }
    }

    let matchedForEdge = false;
    for (const name of candidateNames) {
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) continue;
      const callRegex = new RegExp(`\\b${escapeRegExp(name)}\\s*\\(`);
      const refRegex = new RegExp(`\\b${escapeRegExp(name)}\\b`);
      const targetSym = targetSymbols.find((s) => s.name === name);

      let matchedLine = -1;
      for (let i = 0; i < bodyLines.length; i += 1) {
        const line = bodyLines[i] ?? '';
        if (callRegex.test(line)) {
          matchedLine = startLine + i;
          break;
        }
      }

      if (matchedLine === -1 && edge.importedSymbols.includes(name)) {
        for (let i = 0; i < bodyLines.length; i += 1) {
          const line = bodyLines[i] ?? '';
          if (refRegex.test(line) && !/^\s*import\b/.test(line)) {
            matchedLine = startLine + i;
            break;
          }
        }
      }

      if (matchedLine !== -1) {
        matchedForEdge = true;
        const key = `${edge.toPath}::${name}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          calls.push({
            line: matchedLine,
            targetFile: edge.toPath,
            targetSymbol: targetSym,
            symbolName: name,
            isExternal: false,
          });
        }
      }
    }

    // Fallback: if caller imports the file at runtime and we have no content/body match,
    // follow the edge at the primary exported callable when stepping from file level.
    if (!matchedForEdge && !callerContent && edge.importedSymbols.length > 0) {
      const firstSymName = edge.importedSymbols[0] ?? getBasename(edge.toPath);
      const targetSym = targetSymbols.find((s) => s.name === firstSymName) ?? targetSymbols[0];
      const key = `${edge.toPath}::${targetSym?.name ?? firstSymName}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        calls.push({
          line: startLine,
          targetFile: edge.toPath,
          targetSymbol: targetSym,
          symbolName: targetSym?.name ?? firstSymName,
          isExternal: false,
        });
      }
    }
  }

  // Detect external boundary calls (explicitly declared externalDeps or fetch()).
  for (const rawImport of callerFile.importsRaw) {
    const depName = rawImport.trim();
    if (!depName || depName.startsWith('.') || depName.startsWith('@/')) continue;
    if (externalDeps.has(depName)) {
      const key = `external:${depName}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        calls.push({
          line: startLine,
          targetFile: key,
          targetSymbol: undefined,
          symbolName: depName,
          isExternal: true,
        });
      }
    }
  }

  const externalCallMatchers: ReadonlyArray<{ target: string; regex: RegExp }> = [
    { target: 'fetch', regex: /\bfetch\s*\(/ },
    { target: 'axios', regex: /\baxios\.[A-Za-z]+\s*\(/ },
  ];
  for (const matcher of externalCallMatchers) {
    for (let i = 0; i < bodyLines.length; i += 1) {
      const line = bodyLines[i] ?? '';
      if (matcher.regex.test(line)) {
        const key = `external:${matcher.target}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          calls.push({
            line: startLine + i,
            targetFile: key,
            targetSymbol: undefined,
            symbolName: matcher.target,
            isExternal: true,
          });
        }
        break;
      }
    }
  }

  calls.sort((a, b) => a.line - b.line || a.targetFile.localeCompare(b.targetFile));
  return calls;
}

function buildSequenceDiagramMermaid(steps: readonly DataFlowStep[]): string {
  const participantIds = new Map<string, string>();
  const ensureParticipant = (target: string): string => {
    const existing = participantIds.get(target);
    if (existing) return existing;
    const id = `p_${participantIds.size + 1}`;
    participantIds.set(target, id);
    return id;
  };

  for (const step of steps) {
    ensureParticipant(step.fromFile);
    ensureParticipant(step.toFile);
  }

  const lines: string[] = ['sequenceDiagram'];

  if (participantIds.size === 0) {
    lines.push('  participant p_1 as "entry"');
    lines.push('  p_1->>p_1: "No traceable calls"');
    return lines.join('\n');
  }

  for (const [target, id] of participantIds) {
    lines.push(`  participant ${id} as "${buildParticipantLabel(target)}"`);
  }

  if (steps.length === 1 && steps[0]) {
    const first = steps[0];
    const id = ensureParticipant(first.filePath);
    const msg = sanitizeMermaidText(`entry ${first.symbolName} (L${first.startLine})`);
    lines.push(`  ${id}->>${id}: "${msg || 'entry'}"`);
    return lines.join('\n');
  }

  for (const step of steps) {
    if (step.kind === 'entry') continue;
    const fromId = ensureParticipant(step.fromFile);
    const toId = ensureParticipant(step.toFile);
    const arrow = step.cycleDetected ? '-->>' : '->>';
    const suffix = step.cycleDetected
      ? ' (cycle stopped)'
      : step.kind === 'storage'
        ? ' [storage]'
        : step.kind === 'external'
          ? ' [external]'
          : '';
    const msg = sanitizeMermaidText(`${step.symbolName} L${step.startLine}${suffix}`);
    lines.push(`  ${fromId}${arrow}${toId}: "${msg || 'call'}"`);
  }

  return lines.join('\n');
}

const ENTRY_KIND_ORDER: Record<TraceableEntryKind, number> = {
  route: 0,
  entry_function: 1,
  high_fanout_handler: 2,
};

/**
 * Surfaces traceable routes, entry-point functions, and high-fanOut handlers
 * across non-test repository files.
 */
export function listTraceableEntryPoints(index: RepoIndex): TraceableEntryPoint[] {
  const entries: TraceableEntryPoint[] = [];
  const seen = new Set<string>();

  const symbolsByFile = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const list = symbolsByFile.get(sym.filePath);
    if (list) {
      list.push(sym);
    } else {
      symbolsByFile.set(sym.filePath, [sym]);
    }
  }

  const pushEntry = (entry: TraceableEntryPoint): void => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    entries.push(entry);
  };

  for (const file of Object.values(index.files)) {
    if (file.isTestFile) continue;
    const fileSymbols = symbolsByFile.get(file.path) ?? [];
    const maxLine = Math.max(1, file.lineCount);

    for (const sym of fileSymbols) {
      if (sym.kind === 'route') {
        const bounds = clampLineBounds(sym.startLine, sym.endLine, maxLine);
        pushEntry({
          id: `${file.path}::${sym.id}`,
          filePath: file.path,
          symbolId: sym.id,
          symbolName: sym.name,
          label: `${sym.name} (${getBasename(file.path)})`,
          kind: 'route',
          startLine: bounds.startLine,
          endLine: bounds.endLine,
          fanOut: file.fanOut,
          signature: sym.signature,
        });
      }
    }

    if (file.isEntryPoint) {
      const fnSymbols = fileSymbols.filter(
        (s) => s.exported && (s.kind === 'function' || s.kind === 'method' || s.kind === 'component'),
      );
      if (fnSymbols.length > 0) {
        for (const sym of fnSymbols) {
          const bounds = clampLineBounds(sym.startLine, sym.endLine, maxLine);
          pushEntry({
            id: `${file.path}::${sym.id}`,
            filePath: file.path,
            symbolId: sym.id,
            symbolName: sym.name,
            label: `${sym.name} — ${file.path}`,
            kind: 'entry_function',
            startLine: bounds.startLine,
            endLine: bounds.endLine,
            fanOut: file.fanOut,
            signature: sym.signature,
          });
        }
      } else {
        pushEntry({
          id: `${file.path}::file`,
          filePath: file.path,
          symbolName: getBasename(file.path),
          label: `${file.path} (Entry File)`,
          kind: 'entry_function',
          startLine: 1,
          endLine: maxLine,
          fanOut: file.fanOut,
        });
      }
      continue;
    }

    const isRouteFile = ROUTE_DIR_PATTERN.test(file.path);
    if (isRouteFile || file.fanOut >= 2) {
      const handlerSymbols = fileSymbols.filter(
        (s) => s.exported && (s.kind === 'function' || s.kind === 'method' || s.kind === 'component'),
      );
      for (const sym of handlerSymbols) {
        const bounds = clampLineBounds(sym.startLine, sym.endLine, maxLine);
        pushEntry({
          id: `${file.path}::${sym.id}`,
          filePath: file.path,
          symbolId: sym.id,
          symbolName: sym.name,
          label: `${sym.name} — ${file.path}`,
          kind: 'high_fanout_handler',
          startLine: bounds.startLine,
          endLine: bounds.endLine,
          fanOut: file.fanOut,
          signature: sym.signature,
        });
      }
    }
  }

  entries.sort((a, b) => {
    const orderDiff = ENTRY_KIND_ORDER[a.kind] - ENTRY_KIND_ORDER[b.kind];
    if (orderDiff !== 0) return orderDiff;
    if (b.fanOut !== a.fanOut) return b.fanOut - a.fanOut;
    const pathCmp = a.filePath.localeCompare(b.filePath);
    if (pathCmp !== 0) return pathCmp;
    return a.startLine - b.startLine;
  });

  return entries;
}

/**
 * Traces downstream runtime execution calls starting from a chosen file/symbol,
 * stopping cleanly on cycles, tagging storage/external boundaries, and emitting
 * a strictly sanitized Mermaid sequenceDiagram.
 */
export function traceDataFlow(
  index: RepoIndex,
  fileContents: Record<string, string>,
  entry: TraceDataFlowInput,
): DataFlowTrace {
  const maxDepth = Math.max(1, Math.min(10, Math.floor(entry.maxDepth ?? 5)));
  const entryFile = index.files[entry.filePath];

  if (!entryFile) {
    return {
      entryFilePath: entry.filePath,
      entrySymbolId: entry.symbolId,
      entrySymbolName: getBasename(entry.filePath),
      maxDepth,
      steps: [],
      visitedFiles: [],
      externalBoundaries: [],
      storageBoundaries: [],
      cycleEdges: [],
      truncatedByDepth: false,
      sequenceDiagramMermaid: buildSequenceDiagramMermaid([]),
    };
  }

  const symbolsByFile = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const list = symbolsByFile.get(sym.filePath);
    if (list) {
      list.push(sym);
    } else {
      symbolsByFile.set(sym.filePath, [sym]);
    }
  }

  const outgoingByFile = new Map<string, DependencyEdge[]>();
  for (const edge of index.edges) {
    if (edge.isTypeOnly) continue;
    if (!index.files[edge.toPath]) continue;
    const list = outgoingByFile.get(edge.fromPath);
    if (list) {
      list.push(edge);
    } else {
      outgoingByFile.set(edge.fromPath, [edge]);
    }
  }

  const externalDeps = new Set(index.externalDeps);
  const entrySymbols = symbolsByFile.get(entryFile.path) ?? [];
  const startSymbol = findEntrySymbol(entrySymbols, entry.symbolId);
  const entryContent = fileContents[entryFile.path];
  const entryMaxLine =
    entryFile.lineCount > 0 ? entryFile.lineCount : (entryContent?.split('\n').length ?? 1);
  const entryBounds = clampLineBounds(
    startSymbol?.startLine ?? 1,
    startSymbol?.endLine ?? Math.min(entryMaxLine, 12),
    entryMaxLine,
  );
  const entrySymbolName = startSymbol?.name ?? getBasename(entryFile.path);

  const steps: DataFlowStep[] = [
    {
      stepNumber: 1,
      fromFile: entryFile.path,
      toFile: entryFile.path,
      symbolName: entrySymbolName,
      filePath: entryFile.path,
      startLine: entryBounds.startLine,
      endLine: entryBounds.endLine,
      snippetLines: sliceSnippetLines(entryContent, entryBounds.startLine, entryBounds.endLine),
      kind: 'entry',
      summary: `Starts execution at ${entrySymbolName} in ${entryFile.path}.`,
    },
  ];

  const visitedFiles = new Set<string>([entryFile.path]);
  const storageBoundaries = new Set<string>();
  const externalBoundaries = new Set<string>();
  const cycleEdges: DataFlowCycleEdge[] = [];
  const expandedNodes = new Set<string>();
  const activeFileStack = new Set<string>([entryFile.path]);
  let truncatedByDepth = false;

  const walk = (
    currentFile: IndexedFile,
    currentSymbol: CodeSymbol | undefined,
    depth: number,
  ): void => {
    if (steps.length >= MAX_TRACE_STEPS) return;
    const nodeKey = `${currentFile.path}::${currentSymbol?.name ?? '*'}`;
    if (expandedNodes.has(nodeKey)) return;
    expandedNodes.add(nodeKey);

    const outgoing = outgoingByFile.get(currentFile.path) ?? [];
    const currentContent = fileContents[currentFile.path];
    const detected = detectCallsInBody(
      currentFile,
      currentSymbol,
      currentContent,
      outgoing,
      symbolsByFile,
      externalDeps,
    );

    for (const call of detected) {
      if (steps.length >= MAX_TRACE_STEPS) return;

      if (call.isExternal) {
        const callerMaxLine =
          currentFile.lineCount > 0
            ? currentFile.lineCount
            : (currentContent?.split('\n').length ?? 1);
        const callBounds = clampLineBounds(call.line, call.line + 1, callerMaxLine);
        externalBoundaries.add(call.symbolName);
        steps.push({
          stepNumber: steps.length + 1,
          fromFile: currentFile.path,
          toFile: call.targetFile,
          symbolName: call.symbolName,
          filePath: currentFile.path,
          startLine: callBounds.startLine,
          endLine: callBounds.endLine,
          snippetLines: sliceSnippetLines(currentContent, callBounds.startLine, callBounds.endLine),
          kind: 'external',
          externalTarget: call.symbolName,
          summary: `Crosses external boundary ${call.symbolName} from ${currentFile.path}.`,
        });
        continue;
      }

      if (depth >= maxDepth) {
        truncatedByDepth = true;
        continue;
      }

      const targetFile = index.files[call.targetFile];
      if (!targetFile) continue;

      const targetContent = fileContents[targetFile.path];
      const targetMaxLine =
        targetFile.lineCount > 0 ? targetFile.lineCount : (targetContent?.split('\n').length ?? 1);
      const targetBounds = clampLineBounds(
        call.targetSymbol?.startLine ?? 1,
        call.targetSymbol?.endLine ?? Math.min(targetMaxLine, 8),
        targetMaxLine,
      );

      const isCycle = activeFileStack.has(targetFile.path);
      const isStorage = isStorageBoundary(targetFile.path, call.targetSymbol, targetContent);

      if (isStorage) {
        storageBoundaries.add(targetFile.path);
      }
      visitedFiles.add(targetFile.path);

      if (isCycle) {
        cycleEdges.push({
          fromFile: currentFile.path,
          toFile: targetFile.path,
          symbolName: call.symbolName,
        });
        steps.push({
          stepNumber: steps.length + 1,
          fromFile: currentFile.path,
          toFile: targetFile.path,
          symbolName: call.symbolName,
          filePath: targetFile.path,
          startLine: targetBounds.startLine,
          endLine: targetBounds.endLine,
          snippetLines: sliceSnippetLines(targetContent, targetBounds.startLine, targetBounds.endLine),
          kind: isStorage ? 'storage' : 'internal_call',
          cycleDetected: true,
          summary: `Calls ${call.symbolName} in ${targetFile.path} (cycle detected — traversal stopped).`,
        });
        continue;
      }

      steps.push({
        stepNumber: steps.length + 1,
        fromFile: currentFile.path,
        toFile: targetFile.path,
        symbolName: call.symbolName,
        filePath: targetFile.path,
        startLine: targetBounds.startLine,
        endLine: targetBounds.endLine,
        snippetLines: sliceSnippetLines(targetContent, targetBounds.startLine, targetBounds.endLine),
        kind: isStorage ? 'storage' : 'internal_call',
        summary: isStorage
          ? `Calls storage boundary ${call.symbolName} in ${targetFile.path}.`
          : `Calls ${call.symbolName} in ${targetFile.path}.`,
      });

      const nextNodeKey = `${targetFile.path}::${call.targetSymbol?.name ?? '*'}`;
      if (!expandedNodes.has(nextNodeKey)) {
        activeFileStack.add(targetFile.path);
        walk(targetFile, call.targetSymbol, depth + 1);
        activeFileStack.delete(targetFile.path);
      }
    }
  };

  walk(entryFile, startSymbol, 0);

  return {
    entryFilePath: entryFile.path,
    entrySymbolId: startSymbol?.id,
    entrySymbolName,
    maxDepth,
    steps,
    visitedFiles: Array.from(visitedFiles),
    externalBoundaries: Array.from(externalBoundaries).sort(),
    storageBoundaries: Array.from(storageBoundaries).sort(),
    cycleEdges,
    truncatedByDepth,
    sequenceDiagramMermaid: buildSequenceDiagramMermaid(steps),
  };
}
