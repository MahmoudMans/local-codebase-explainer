import {
  MODE_A_BUDGET,
  type GetRepoMapOutput,
  type IndexedFile,
  type RepoIndex,
} from '@/types';
import { estimateTokens } from './estimator';

export interface BuildRepoMapOptions {
  scopePath?: string;
  maxTokens?: number;
  query?: string;
  includeTests?: boolean;
}

function normalizeScopePrefix(raw?: string): string | undefined {
  if (!raw) {
    return undefined;
  }
  const normalized = raw
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/+$/, '');
  if (normalized === '' || normalized === '.') {
    return undefined;
  }
  return normalized;
}

function matchesScope(filePath: string, scopePrefix?: string): boolean {
  if (!scopePrefix) {
    return true;
  }
  return filePath === scopePrefix || filePath.startsWith(`${scopePrefix}/`);
}

function tokenizeQuery(query: string): string[] {
  const splitCamel = query.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const rawTerms = splitCamel.toLowerCase().split(/[^a-z0-9_$]+/);
  const unique = new Set<string>();
  for (const term of rawTerms) {
    if (term.length > 0) {
      unique.add(term);
    }
  }
  return [...unique];
}

function computeLexicalOverlap(
  file: IndexedFile,
  index: RepoIndex,
  queryTerms: readonly string[],
): number {
  if (queryTerms.length === 0) {
    return 0;
  }
  const symbolNames: string[] = [];
  for (const symbolId of file.symbolIds) {
    const sym = index.symbols[symbolId];
    if (sym) {
      symbolNames.push(sym.name, sym.signature);
    }
  }
  const haystack = [
    file.path,
    ...file.exportNames,
    file.skeletonText,
    ...symbolNames,
  ]
    .join(' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();

  let matched = 0;
  for (const term of queryTerms) {
    if (haystack.includes(term)) {
      matched += 1;
    }
  }
  return matched / queryTerms.length;
}

function formatSkeletonLine(file: IndexedFile): string {
  const compactSkeleton = file.skeletonText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('; ');
  if (compactSkeleton.length === 0) {
    return `${file.path} (fanIn=${file.fanIn})`;
  }
  return `${file.path} (fanIn=${file.fanIn}): ${compactSkeleton}`;
}

function formatOmissionFooter(omittedCount: number): string {
  return `... (+${omittedCount} lower-ranked files omitted — narrow scope or call search_symbols)`;
}

/**
 * Builds a skeleton-first compressed repository map per Blueprint Section 3.
 * Score: 0.5 * hubScore + 0.3 * lexicalQueryOverlap + 0.2 * entryPointBoost.
 */
export function buildCompressedRepoMap(
  index: RepoIndex,
  options: BuildRepoMapOptions = {},
): GetRepoMapOutput {
  const scopePrefix = normalizeScopePrefix(options.scopePath);
  const includeTests = options.includeTests ?? false;
  const maxTokens = Math.max(0, Math.floor(options.maxTokens ?? MODE_A_BUDGET.repoMapMaxTokens));
  const queryTerms = options.query ? tokenizeQuery(options.query) : [];

  const ranked: Array<{ file: IndexedFile; score: number }> = [];
  for (const file of Object.values(index.files)) {
    if (!includeTests && file.isTestFile) {
      continue;
    }
    if (!matchesScope(file.path, scopePrefix)) {
      continue;
    }
    const clampedHub = Math.max(0, Math.min(1, file.hubScore));
    const lexicalOverlap = computeLexicalOverlap(file, index, queryTerms);
    const entryPointBoost = file.isEntryPoint ? 1 : 0;
    const score = 0.5 * clampedHub + 0.3 * lexicalOverlap + 0.2 * entryPointBoost;
    ranked.push({ file, score });
  }

  if (ranked.length === 0) {
    return { mapText: '', includedFiles: 0, omittedFiles: 0 };
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.file.fanIn !== a.file.fanIn) {
      return b.file.fanIn - a.file.fanIn;
    }
    return a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0;
  });

  const emittedLines: string[] = [];
  for (let i = 0; i < ranked.length; i += 1) {
    const entry = ranked[i];
    if (!entry) {
      continue;
    }
    const candidateLine = formatSkeletonLine(entry.file);
    const nextLines = [...emittedLines, candidateLine];
    const remainingAfter = ranked.length - (i + 1);
    const candidateText =
      remainingAfter > 0
        ? [...nextLines, formatOmissionFooter(remainingAfter)].join('\n')
        : nextLines.join('\n');

    if (estimateTokens(candidateText) > maxTokens) {
      break;
    }
    emittedLines.push(candidateLine);
  }

  const includedFiles = emittedLines.length;
  const omittedFiles = ranked.length - includedFiles;
  if (omittedFiles > 0) {
    emittedLines.push(formatOmissionFooter(omittedFiles));
  }

  return {
    mapText: emittedLines.join('\n'),
    includedFiles,
    omittedFiles,
  };
}
