import {
  MODE_A_BUDGET,
  type CodeSymbol,
  type ContextBudgetProfile,
  type DependencyEdge,
  type DirectoryTreeEntry,
  type FindReferencesInput,
  type FindReferencesOutput,
  type GetDependenciesInput,
  type GetDependenciesOutput,
  type GetDependentsInput,
  type GetDependentsOutput,
  type GetPrescanFindingsInput,
  type GetPrescanFindingsOutput,
  type GetRepoMapInput,
  type GetRepoMapOutput,
  type GrepCodeHit,
  type GrepCodeInput,
  type GrepCodeOutput,
  type ListDirectoryTreeInput,
  type ListDirectoryTreeOutput,
  type PreScanFinding,
  type ReadFileLinesInput,
  type ReadFileLinesOutput,
  type ReadFileSkeletonInput,
  type ReadFileSkeletonOutput,
  type RepoIndex,
  type SearchSymbolsInput,
  type SearchSymbolsOutput,
  type SymbolMatch,
  type ToolInputMap,
  type ToolName,
  type ToolOutputMap,
} from '@/types';
import { buildCompressedRepoMap } from '@/engine/budget';
import { compileSafeRegex, escapeRegExp, globToRegExp } from './pattern';
import {
  matchesScopePrefix,
  normalizeScopePrefix,
  normalizeToolPath,
  validateToolArgs,
} from './validation';

const SEVERITY_RANK: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

export type SearchSymbolsDelegate = (
  input: SearchSymbolsInput,
) => SymbolMatch[] | Promise<SymbolMatch[]>;

export interface ReadOnlyToolExecutorOptions {
  index: RepoIndex;
  fileContents: Record<string, string>;
  budget?: ContextBudgetProfile;
  searchSymbolsDelegate?: SearchSymbolsDelegate;
}

export interface ToolExecutionResult<T extends ToolName = ToolName> {
  tool: T;
  output: ToolOutputMap[T];
  durationMs: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function splitLines(content: string): string[] {
  return content === '' ? [] : content.split(/\r?\n/);
}

function tokenizeSearchQuery(query: string): string[] {
  const splitCamel = query.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const unique = new Set<string>();
  for (const part of splitCamel.toLowerCase().split(/[^a-z0-9_$]+/)) {
    if (part.length > 0) {
      unique.add(part);
    }
  }
  return [...unique];
}

export class ReadOnlyToolExecutor {
  private readonly index: RepoIndex;
  private readonly fileContents: Record<string, string>;
  private readonly budget: ContextBudgetProfile;
  private readonly searchSymbolsDelegate?: SearchSymbolsDelegate;

  constructor(options: ReadOnlyToolExecutorOptions) {
    this.index = options.index;
    this.fileContents = options.fileContents;
    this.budget = options.budget ? { ...options.budget } : { ...MODE_A_BUDGET };
    if (options.searchSymbolsDelegate) {
      this.searchSymbolsDelegate = options.searchSymbolsDelegate;
    }
  }

  async executeTool<T extends ToolName>(
    tool: T,
    args: ToolInputMap[T],
  ): Promise<ToolExecutionResult<T>> {
    const start = nowMs();
    const validated = validateToolArgs(tool, args);
    const output = await this.dispatch(tool, validated);
    const durationMs = Math.max(0, nowMs() - start);
    return {
      tool,
      output: output as ToolOutputMap[T],
      durationMs,
    };
  }

  private async dispatch<T extends ToolName>(
    tool: T,
    args: ToolInputMap[T],
  ): Promise<ToolOutputMap[ToolName]> {
    switch (tool) {
      case 'get_repo_map':
        return this.getRepoMap(args as GetRepoMapInput);
      case 'list_directory_tree':
        return this.listDirectoryTree(args as ListDirectoryTreeInput);
      case 'search_symbols':
        return this.searchSymbols(args as SearchSymbolsInput);
      case 'grep_code':
        return this.grepCode(args as GrepCodeInput);
      case 'read_file_skeleton':
        return this.readFileSkeleton(args as ReadFileSkeletonInput);
      case 'read_file_lines':
        return this.readFileLines(args as ReadFileLinesInput);
      case 'get_dependencies':
        return this.getDependencies(args as GetDependenciesInput);
      case 'get_dependents':
        return this.getDependents(args as GetDependentsInput);
      case 'find_references':
        return this.findReferences(args as FindReferencesInput);
      case 'get_prescan_findings':
        return this.getPrescanFindings(args as GetPrescanFindingsInput);
    }
  }

  private getRepoMap(args: GetRepoMapInput): GetRepoMapOutput {
    const requestedMax = args.maxTokens;
    const boundedMaxTokens =
      requestedMax === undefined
        ? this.budget.repoMapMaxTokens
        : Math.min(Math.max(0, Math.floor(requestedMax)), this.budget.repoMapMaxTokens);

    return buildCompressedRepoMap(this.index, {
      ...(args.scopePath !== undefined
        ? { scopePath: normalizeScopePrefix(args.scopePath, 'get_repo_map') }
        : {}),
      maxTokens: boundedMaxTokens,
    });
  }

  private listDirectoryTree(args: ListDirectoryTreeInput): ListDirectoryTreeOutput {
    const scopePrefix = normalizeScopePrefix(args.path, 'list_directory_tree');
    const maxDepth =
      args.depth === undefined ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(args.depth));
    const includeTests = args.includeTests ?? false;

    const dirs = new Set<string>();
    const fileEntries: DirectoryTreeEntry[] = [];

    for (const file of Object.values(this.index.files)) {
      if (!includeTests && file.isTestFile) {
        continue;
      }
      if (!matchesScopePrefix(file.path, scopePrefix)) {
        continue;
      }

      const relPath = scopePrefix
        ? file.path === scopePrefix
          ? ''
          : file.path.slice(scopePrefix.length + 1)
        : file.path;

      const relSegments = relPath === '' ? [] : relPath.split('/');
      if (relSegments.length === 0) {
        if (maxDepth >= 0) {
          fileEntries.push({
            path: file.path,
            type: 'file',
            language: file.language,
            lineCount: file.lineCount,
            hubScore: file.hubScore,
          });
        }
        continue;
      }

      // Synthesize ancestor directories up to maxDepth
      const dirDepthLimit = Math.min(relSegments.length - 1, maxDepth);
      for (let d = 1; d <= dirDepthLimit; d += 1) {
        const subDir = relSegments.slice(0, d).join('/');
        const fullDir = scopePrefix ? `${scopePrefix}/${subDir}` : subDir;
        dirs.add(fullDir);
      }

      if (relSegments.length <= maxDepth) {
        fileEntries.push({
          path: file.path,
          type: 'file',
          language: file.language,
          lineCount: file.lineCount,
          hubScore: file.hubScore,
        });
      }
    }

    const entries: DirectoryTreeEntry[] = [
      ...[...dirs].map((dirPath) => ({ path: dirPath, type: 'directory' as const })),
      ...fileEntries,
    ];
    entries.sort((a, b) => compareStrings(a.path, b.path));

    return { entries };
  }

  private async searchSymbols(args: SearchSymbolsInput): Promise<SearchSymbolsOutput> {
    const limit = args.limit === undefined ? 20 : Math.max(0, Math.floor(args.limit));
    if (limit === 0) {
      return { matches: [] };
    }

    if (this.searchSymbolsDelegate) {
      const delegated = await this.searchSymbolsDelegate({ ...args, limit });
      return { matches: delegated.slice(0, limit) };
    }

    const trimmedQuery = args.query.trim().toLowerCase();
    const tokens = tokenizeSearchQuery(args.query);
    const languageFilter = args.language?.toLowerCase();

    const scored: Array<{ sym: CodeSymbol; score: number }> = [];
    for (const sym of Object.values(this.index.symbols)) {
      if (args.kind && sym.kind !== args.kind) {
        continue;
      }
      const file = this.index.files[sym.filePath];
      if (languageFilter && file?.language.toLowerCase() !== languageFilter) {
        continue;
      }

      let score = 0;
      if (trimmedQuery.length === 0) {
        score = (sym.exported ? 2 : 0) + (file?.hubScore ?? 0);
      } else {
        const nameLower = sym.name.toLowerCase();
        const sigLower = sym.signature.toLowerCase();
        const docLower = (sym.docstring ?? '').toLowerCase();
        const pathLower = sym.filePath.toLowerCase();

        if (nameLower === trimmedQuery) {
          score += 100;
        } else if (nameLower.startsWith(trimmedQuery)) {
          score += 60;
        } else if (nameLower.includes(trimmedQuery)) {
          score += 40;
        }

        if (sigLower.includes(trimmedQuery)) {
          score += 20;
        }
        if (docLower.includes(trimmedQuery)) {
          score += 12;
        }
        if (pathLower.includes(trimmedQuery)) {
          score += 8;
        }

        for (const token of tokens) {
          if (nameLower.includes(token)) {
            score += 15;
          }
          if (sigLower.includes(token)) {
            score += 8;
          }
          if (docLower.includes(token)) {
            score += 5;
          }
          if (pathLower.includes(token)) {
            score += 3;
          }
        }

        if (score === 0) {
          continue;
        }
        score += (sym.exported ? 2 : 0) + (file?.hubScore ?? 0);
      }

      scored.push({ sym, score });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      const fileCmp = compareStrings(a.sym.filePath, b.sym.filePath);
      if (fileCmp !== 0) {
        return fileCmp;
      }
      if (a.sym.startLine !== b.sym.startLine) {
        return a.sym.startLine - b.sym.startLine;
      }
      return compareStrings(a.sym.name, b.sym.name);
    });

    const matches: SymbolMatch[] = scored.slice(0, limit).map(({ sym }) => ({
      symbolId: sym.id,
      filePath: sym.filePath,
      name: sym.name,
      kind: sym.kind,
      signature: sym.signature,
      startLine: sym.startLine,
      endLine: sym.endLine,
    }));

    return { matches };
  }

  private grepCode(args: GrepCodeInput): GrepCodeOutput {
    const isRegex = args.isRegex ?? false;
    const maxHits = args.maxHits === undefined ? 50 : Math.max(0, Math.floor(args.maxHits));

    let matcher: (line: string) => boolean;
    if (isRegex) {
      const compiled = compileSafeRegex(args.pattern);
      matcher = (line: string) => compiled.test(line);
    } else {
      if (args.pattern.length === 0) {
        throw new Error('Grep pattern must not be empty');
      }
      matcher = (line: string) => line.includes(args.pattern);
    }

    const globRegex = args.glob ? globToRegExp(args.glob) : undefined;
    const hits: GrepCodeHit[] = [];
    let truncated = false;

    const sortedPaths = Object.keys(this.fileContents).sort(compareStrings);
    outer: for (const filePath of sortedPaths) {
      if (globRegex && !globRegex.test(filePath)) {
        continue;
      }
      const content = this.fileContents[filePath];
      if (content === undefined) {
        continue;
      }
      const lines = splitLines(content);
      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i] ?? '';
        if (!matcher(lineText)) {
          continue;
        }
        if (hits.length >= maxHits) {
          truncated = true;
          break outer;
        }
        hits.push({
          filePath,
          line: i + 1,
          text: lineText,
          contextBefore: lines.slice(Math.max(0, i - 2), i),
          contextAfter: lines.slice(i + 1, Math.min(lines.length, i + 3)),
        });
      }
    }

    return { hits, truncated };
  }

  private readFileSkeleton(args: ReadFileSkeletonInput): ReadFileSkeletonOutput {
    const filePath = normalizeToolPath(args.filePath, 'read_file_skeleton');
    const file = this.index.files[filePath];
    if (!file) {
      throw new Error(`File not found in RepoIndex: "${filePath}"`);
    }
    return {
      filePath: file.path,
      lineCount: file.lineCount,
      importsRaw: [...file.importsRaw],
      skeletonText: file.skeletonText,
      fanIn: file.fanIn,
      fanOut: file.fanOut,
    };
  }

  private readFileLines(args: ReadFileLinesInput): ReadFileLinesOutput {
    const filePath = normalizeToolPath(args.filePath, 'read_file_lines');
    const content = this.fileContents[filePath];
    if (content === undefined) {
      throw new Error(`File content not found: "${filePath}"`);
    }

    const requestedStart = Math.max(1, Math.floor(args.startLine));
    const requestedEnd = Math.floor(args.endLine);
    if (requestedEnd < requestedStart) {
      throw new Error(
        `Invalid line range for "${filePath}": startLine (${requestedStart}) must be <= endLine (${requestedEnd})`,
      );
    }

    const lines = splitLines(content);
    if (lines.length === 0 || requestedStart > lines.length) {
      return {
        filePath,
        startLine: requestedStart,
        endLine: requestedStart,
        numberedText: '',
        truncated: false,
      };
    }

    const clampedFileEnd = Math.min(requestedEnd, lines.length);
    const maxLines = Math.max(1, this.budget.maxLinesPerRead);
    const requestedSpan = clampedFileEnd - requestedStart + 1;
    const truncated = requestedSpan > maxLines;
    const effectiveEnd = truncated ? requestedStart + maxLines - 1 : clampedFileEnd;

    const numberedLines: string[] = [];
    for (let lineNum = requestedStart; lineNum <= effectiveEnd; lineNum += 1) {
      const text = lines[lineNum - 1] ?? '';
      numberedLines.push(text.length > 0 ? `${lineNum}| ${text}` : `${lineNum}|`);
    }

    return {
      filePath,
      startLine: requestedStart,
      endLine: effectiveEnd,
      numberedText: numberedLines.join('\n'),
      truncated,
    };
  }

  private getDependencies(args: GetDependenciesInput): GetDependenciesOutput {
    const filePath = normalizeToolPath(args.filePath, 'get_dependencies');
    if (!this.index.files[filePath]) {
      throw new Error(`File not found in RepoIndex: "${filePath}"`);
    }

    const maxDepth = args.depth === undefined ? 2 : Math.max(0, Math.floor(args.depth));
    const includeTypeOnly = args.includeTypeOnly ?? true;

    const adjacency = new Map<string, DependencyEdge[]>();
    for (const edge of this.index.edges) {
      if (!includeTypeOnly && edge.isTypeOnly) {
        continue;
      }
      const list = adjacency.get(edge.fromPath);
      if (list) {
        list.push(edge);
      } else {
        adjacency.set(edge.fromPath, [edge]);
      }
    }

    const visited = new Set<string>([filePath]);
    const collectedEdges: DependencyEdge[] = [];
    const seenEdges = new Set<string>();
    const queue: Array<{ path: string; depth: number }> = [{ path: filePath, depth: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || current.depth >= maxDepth) {
        continue;
      }
      const outgoing = adjacency.get(current.path) ?? [];
      const sortedOutgoing = [...outgoing].sort((a, b) => compareStrings(a.toPath, b.toPath));
      for (const edge of sortedOutgoing) {
        const edgeKey = `${edge.fromPath}::${edge.toPath}::${edge.isTypeOnly ? 'type' : 'rt'}`;
        if (!seenEdges.has(edgeKey)) {
          seenEdges.add(edgeKey);
          collectedEdges.push(edge);
        }
        if (!visited.has(edge.toPath)) {
          visited.add(edge.toPath);
          queue.push({ path: edge.toPath, depth: current.depth + 1 });
        }
      }
    }

    return {
      nodes: [...visited].sort(compareStrings),
      edges: collectedEdges,
    };
  }

  private getDependents(args: GetDependentsInput): GetDependentsOutput {
    const filePath = normalizeToolPath(args.filePath, 'get_dependents');
    if (!this.index.files[filePath]) {
      throw new Error(`File not found in RepoIndex: "${filePath}"`);
    }

    const maxDepth = args.depth === undefined ? 3 : Math.max(0, Math.floor(args.depth));

    const reverseAdj = new Map<string, string[]>();
    for (const edge of this.index.edges) {
      const importers = reverseAdj.get(edge.toPath);
      if (importers) {
        importers.push(edge.fromPath);
      } else {
        reverseAdj.set(edge.toPath, [edge.fromPath]);
      }
    }

    const visited = new Set<string>([filePath]);
    const direct: string[] = [];
    const transitive: Array<{ path: string; hop: number }> = [];
    const queue: Array<{ path: string; hop: number }> = [{ path: filePath, hop: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || current.hop >= maxDepth) {
        continue;
      }
      const importers = reverseAdj.get(current.path) ?? [];
      const sortedImporters = [...importers].sort(compareStrings);
      for (const importer of sortedImporters) {
        if (visited.has(importer)) {
          continue;
        }
        visited.add(importer);
        const nextHop = current.hop + 1;
        if (nextHop === 1) {
          direct.push(importer);
        } else {
          transitive.push({ path: importer, hop: nextHop });
        }
        queue.push({ path: importer, hop: nextHop });
      }
    }

    direct.sort(compareStrings);
    transitive.sort((a, b) => (a.hop !== b.hop ? a.hop - b.hop : compareStrings(a.path, b.path)));

    return {
      direct,
      transitive,
      totalImpacted: direct.length + transitive.length,
    };
  }

  private findReferences(args: FindReferencesInput): FindReferencesOutput {
    const symbolName = args.symbolName.trim();
    if (symbolName.length === 0) {
      throw new Error('symbolName must not be empty');
    }

    const scopePrefix = normalizeScopePrefix(args.scopePath, 'find_references');
    const limit = args.limit === undefined ? 50 : Math.max(0, Math.floor(args.limit));

    const definitions = Object.values(this.index.symbols)
      .filter(
        (sym) => sym.name === symbolName && matchesScopePrefix(sym.filePath, scopePrefix),
      )
      .sort((a, b) => {
        const fileCmp = compareStrings(a.filePath, b.filePath);
        return fileCmp !== 0 ? fileCmp : a.startLine - b.startLine;
      });

    const defLineKeys = new Set(definitions.map((sym) => `${sym.filePath}::${sym.startLine}`));
    const identifierRegex = new RegExp(
      `(?:^|[^A-Za-z0-9_$])${escapeRegExp(symbolName)}(?![A-Za-z0-9_$])`,
    );

    const usages: Array<{ filePath: string; line: number; snippet: string }> = [];
    if (limit > 0) {
      const sortedPaths = Object.keys(this.fileContents).sort(compareStrings);
      outer: for (const filePath of sortedPaths) {
        if (!matchesScopePrefix(filePath, scopePrefix)) {
          continue;
        }
        const content = this.fileContents[filePath];
        if (content === undefined) {
          continue;
        }
        const lines = splitLines(content);
        for (let i = 0; i < lines.length; i += 1) {
          const lineNum = i + 1;
          if (defLineKeys.has(`${filePath}::${lineNum}`)) {
            continue;
          }
          const lineText = lines[i] ?? '';
          if (identifierRegex.test(lineText)) {
            usages.push({
              filePath,
              line: lineNum,
              snippet: lineText.trim(),
            });
            if (usages.length >= limit) {
              break outer;
            }
          }
        }
      }
    }

    return { definitions, usages };
  }

  private getPrescanFindings(args: GetPrescanFindingsInput): GetPrescanFindingsOutput {
    const targetFile =
      args.filePath !== undefined
        ? normalizeToolPath(args.filePath, 'get_prescan_findings')
        : undefined;
    const minRank =
      args.minSeverity !== undefined
        ? (SEVERITY_RANK[args.minSeverity as PreScanFinding['severity']] ?? 0)
        : 0;

    const findings = this.index.preScanFindings
      .filter((finding) => {
        if (targetFile !== undefined && finding.filePath !== targetFile) {
          return false;
        }
        if (args.category !== undefined && finding.category !== args.category) {
          return false;
        }
        if (SEVERITY_RANK[finding.severity] < minRank) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
        if (sevDiff !== 0) {
          return sevDiff;
        }
        const fileCmp = compareStrings(a.filePath, b.filePath);
        if (fileCmp !== 0) {
          return fileCmp;
        }
        if (a.startLine !== b.startLine) {
          return a.startLine - b.startLine;
        }
        return compareStrings(a.ruleId, b.ruleId);
      });

    return { findings };
  }
}
