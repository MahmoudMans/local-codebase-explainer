import type { CodeSymbol, IndexedFile, RepoIndex } from '@/types';

export interface UnusedExportCandidate {
  filePath: string;
  exportName: string;
  symbolId?: string;
  kind?: CodeSymbol['kind'];
  line: number;
  endLine: number;
  reason: string;
  snippet: string;
}

export interface OrphanModuleCandidate {
  filePath: string;
  language: string;
  lineCount: number;
  exportCount: number;
  fanIn: number;
  fanOut: number;
  reason: string;
}

export interface DeadCodeReport {
  unusedExports: UnusedExportCandidate[];
  orphanModules: OrphanModuleCandidate[];
  excludedEntryPoints: string[];
}

const CODE_LANGUAGES = new Set([
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'python',
  'go',
  'rust',
  'java',
  'c',
  'cpp',
]);

const BARREL_OR_MAIN_BASENAME_RE =
  /^(?:index|main|__init__|__main__|app|server)\.(?:[cm]?[jt]sx?|py|go|rs)$/i;
const ROUTE_PATH_RE = /(?:^|\/)(?:routes?|pages?|app\/api|endpoints?|controllers?)\//i;
const CONFIG_OR_DECL_RE =
  /(?:\.d\.ts$|\.config\.[cm]?[jt]s$|(?:^|\/)(?:vite|vitest|eslint|playwright|tailwind|postcss|next|rollup|webpack)\.config\.|(?:^|\/)(?:package\.json|tsconfig.*\.json|pyproject\.toml|go\.mod|Cargo\.toml)$)/i;

function normalizePosixRelative(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').replace(/\/+/g, '/');
}

function collectExportTargets(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const normalized = normalizePosixRelative(value);
    if (normalized.length > 0) {
      out.add(normalized);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectExportTargets(item, out);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectExportTargets(nested, out);
    }
  }
}

/**
 * Extracts normalized repo-relative entry targets declared in `package.json`
 * (`main`, `module`, `bin`, and `exports`).
 */
export function extractManifestEntryTargets(fileContents: Record<string, string>): Set<string> {
  const targets = new Set<string>();
  const pkgRaw = fileContents['package.json'];
  if (!pkgRaw) {
    return targets;
  }

  try {
    const parsed = JSON.parse(pkgRaw) as Record<string, unknown>;
    collectExportTargets(parsed.main, targets);
    collectExportTargets(parsed.module, targets);
    collectExportTargets(parsed.bin, targets);
    collectExportTargets(parsed.exports, targets);
  } catch {
    // Malformed package.json is ignored gracefully.
  }

  return targets;
}

function getBasename(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

function escapeLiteralRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isCommentOnlyLine(line: string, language: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (language === 'python') {
    return trimmed.startsWith('#');
  }
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

export function isExcludedEntryOrRouteFile(
  file: IndexedFile,
  fileSymbols: readonly CodeSymbol[],
  manifestEntries: ReadonlySet<string>,
): boolean {
  if (file.isEntryPoint || file.isTestFile) {
    return true;
  }
  if (manifestEntries.has(file.path)) {
    return true;
  }
  if (CONFIG_OR_DECL_RE.test(file.path)) {
    return true;
  }
  if (BARREL_OR_MAIN_BASENAME_RE.test(getBasename(file.path))) {
    return true;
  }
  if (ROUTE_PATH_RE.test(file.path)) {
    return true;
  }
  if (fileSymbols.some((sym) => sym.kind === 'route')) {
    return true;
  }
  return false;
}

function findExportLine(
  file: IndexedFile,
  exportName: string,
  fileSymbols: readonly CodeSymbol[],
  lines: readonly string[],
): { symbol?: CodeSymbol; line: number; endLine: number; snippet: string } {
  const symbol = fileSymbols.find((s) => s.name === exportName && s.exported);
  if (symbol) {
    const snippet = (lines[symbol.startLine - 1] ?? symbol.signature).trim().slice(0, 200);
    return {
      symbol,
      line: symbol.startLine,
      endLine: Math.max(symbol.startLine, symbol.endLine),
      snippet,
    };
  }

  const fallbackRe = new RegExp(
    file.language === 'python'
      ? `^(?:async\\s+)?(?:def|class)\\s+${escapeLiteralRegex(exportName)}\\b|^${escapeLiteralRegex(exportName)}\\s*=`
      : `\\bexport\\b[^;\\n]*\\b${escapeLiteralRegex(exportName)}\\b|\\b${escapeLiteralRegex(exportName)}\\b`,
  );
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? '';
    if (fallbackRe.test(lineText)) {
      return {
        line: i + 1,
        endLine: i + 1,
        snippet: lineText.trim().slice(0, 200),
      };
    }
  }

  return {
    line: 1,
    endLine: 1,
    snippet: (lines[0] ?? `export ${exportName}`).trim().slice(0, 200),
  };
}

function buildCodeOnlyContentCache(
  index: RepoIndex,
  fileContents: Record<string, string>,
): Map<string, string> {
  const cache = new Map<string, string>();
  for (const [filePath, content] of Object.entries(fileContents)) {
    const lang = index.files[filePath]?.language ?? 'text';
    const filtered = content
      .split(/\r?\n/)
      .filter((line) => !isCommentOnlyLine(line, lang))
      .join('\n');
    cache.set(filePath, filtered);
  }
  return cache;
}

function hasDynamicModuleReference(
  targetPath: string,
  otherFilesCode: Map<string, string>,
): boolean {
  const withoutExt = targetPath.replace(/\.[^/.]+$/, '');
  const basenameWithoutExt = getBasename(withoutExt);
  if (basenameWithoutExt.length < 2) {
    return false;
  }

  const stemPattern = escapeLiteralRegex(basenameWithoutExt);
  const dynamicImportRe = new RegExp(
    `(?:import|require)\\s*\\([^)]*['"\`][^'"\`]*${stemPattern}(?:\\.[a-z]+)?['"\`]`,
  );

  for (const [otherPath, code] of otherFilesCode.entries()) {
    if (otherPath === targetPath) {
      continue;
    }
    if (dynamicImportRe.test(code)) {
      return true;
    }
  }
  return false;
}

/**
 * Identifies probable unused exports and orphan modules (`US-3.12`) while
 * automatically excluding entry points, `index.*` barrels, route files,
 * `package.json` `main`/`exports` targets, config/declaration files, and tests.
 */
export function findDeadCodeCandidates(
  index: RepoIndex,
  fileContents: Record<string, string>,
): DeadCodeReport {
  const manifestEntries = extractManifestEntryTargets(fileContents);
  const symbolsByFile = new Map<string, CodeSymbol[]>();
  for (const symbol of Object.values(index.symbols)) {
    const existing = symbolsByFile.get(symbol.filePath);
    if (existing) {
      existing.push(symbol);
    } else {
      symbolsByFile.set(symbol.filePath, [symbol]);
    }
  }

  const incomingEdgesByFile = new Map<string, typeof index.edges>();
  for (const edge of index.edges) {
    if (edge.fromPath === edge.toPath) {
      continue;
    }
    const existing = incomingEdgesByFile.get(edge.toPath);
    if (existing) {
      existing.push(edge);
    } else {
      incomingEdgesByFile.set(edge.toPath, [edge]);
    }
  }

  const codeOnlyByFile = buildCodeOnlyContentCache(index, fileContents);
  const unusedExports: UnusedExportCandidate[] = [];
  const orphanModules: OrphanModuleCandidate[] = [];
  const excludedEntryPoints: string[] = [];

  const sortedPaths = Object.keys(index.files).sort();

  for (const filePath of sortedPaths) {
    const file = index.files[filePath];
    if (!file || !CODE_LANGUAGES.has(file.language)) {
      continue;
    }

    const fileSymbols = symbolsByFile.get(filePath) ?? [];
    if (isExcludedEntryOrRouteFile(file, fileSymbols, manifestEntries)) {
      if (!file.isTestFile && !CONFIG_OR_DECL_RE.test(file.path)) {
        excludedEntryPoints.push(filePath);
      }
      continue;
    }

    const incomingEdges = incomingEdgesByFile.get(filePath) ?? [];
    const hasNamespaceOrDefaultImport = incomingEdges.some((edge) =>
      edge.importedSymbols.some((sym) => sym === '*' || sym.startsWith('* as ')),
    );

    if (
      file.fanIn === 0 &&
      incomingEdges.length === 0 &&
      !hasDynamicModuleReference(filePath, codeOnlyByFile)
    ) {
      orphanModules.push({
        filePath,
        language: file.language,
        lineCount: file.lineCount,
        exportCount: file.exportNames.length,
        fanIn: file.fanIn,
        fanOut: file.fanOut,
        reason: 'No internal importers or dynamic import references found',
      });
    }

    const rawContent = fileContents[filePath] ?? '';
    const lines = rawContent === '' ? [] : rawContent.split(/\r?\n/);

    const uniqueExportNames = [...new Set(file.exportNames)].sort();
    for (const exportName of uniqueExportNames) {
      if (exportName.length === 0 || exportName === '*') {
        continue;
      }

      if (hasNamespaceOrDefaultImport) {
        continue;
      }

      const importedDirectly = incomingEdges.some((edge) =>
        edge.importedSymbols.some((sym) => sym === exportName || sym.startsWith(`${exportName} as `)),
      );
      if (importedDirectly) {
        continue;
      }

      const identRe = new RegExp(
        `(?:^|[^A-Za-z0-9_$])${escapeLiteralRegex(exportName)}(?![A-Za-z0-9_$])`,
      );
      let referencedExternally = false;
      for (const [otherPath, otherCode] of codeOnlyByFile.entries()) {
        if (otherPath === filePath) {
          continue;
        }
        const otherFile = index.files[otherPath];
        if (otherFile?.isTestFile) {
          continue;
        }
        if (identRe.test(otherCode)) {
          referencedExternally = true;
          break;
        }
      }

      if (!referencedExternally) {
        const loc = findExportLine(file, exportName, fileSymbols, lines);
        unusedExports.push({
          filePath,
          exportName,
          ...(loc.symbol !== undefined ? { symbolId: loc.symbol.id, kind: loc.symbol.kind } : {}),
          line: loc.line,
          endLine: loc.endLine,
          reason: '0 internal cross-file references found',
          snippet: loc.snippet,
        });
      }
    }
  }

  return {
    unusedExports,
    orphanModules,
    excludedEntryPoints,
  };
}
