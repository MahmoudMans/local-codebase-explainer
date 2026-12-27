import type { RawRepoFile } from '@/types';
import type { SupportedWasmLanguage } from '@/engine/wasm/loader';
import {
  createGitignoreMatcher,
  getIgnoredDirectorySegment,
  isBinaryExtension,
  isBinaryText,
  isGeneratedFile,
  isLockfilePath,
  isMinifiedFile,
  isNoiseFilePath,
  isTestFilePath,
  parseGitignore,
  type SkipReason,
} from './filters';
import { detectMonorepoPackages, type MonorepoPackage } from './monorepo';
import { getBasename, getDirname, getExtension, normalizeRepoPath } from './paths';

export const DEFAULT_MAX_FILE_SIZE_KB = 512;

export interface IngestionFilterOptions {
  skipTests?: boolean;
  skipGenerated?: boolean;
  maxFileSizeKb?: number;
  selectedPackages?: string[];
  excludedPaths?: string[];
  gitignoreContents?: Array<{ baseDir: string; content: string }>;
}

export interface SkippedFileEntry {
  path: string;
  reason: SkipReason;
}

export interface LargestFileEntry {
  path: string;
  sizeBytes: number;
  lineCount: number;
  language: string;
}

export interface IndexBudgetEstimate {
  totalFiles: number;
  includedFiles: number;
  skippedFiles: number;
  languageCounts: Record<string, number>;
  estimatedLoc: number;
  largestFiles: LargestFileEntry[];
  skippedDirs: string[];
  wasmGrammarsNeeded: SupportedWasmLanguage[];
  estimatedParseTimeMs: number;
  monorepoPackages: MonorepoPackage[];
}

export interface FilterRepoFilesResult {
  includedFiles: RawRepoFile[];
  skipped: SkippedFileEntry[];
  skippedDirs: string[];
  monorepoPackages: MonorepoPackage[];
}

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'jsx',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.inl': 'cpp',
  '.sql': 'sql',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.css': 'css',
  '.scss': 'css',
  '.less': 'css',
  '.html': 'html',
  '.htm': 'html',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
};

const LANGUAGE_TO_WASM_GRAMMAR: Record<string, SupportedWasmLanguage> = {
  typescript: 'typescript',
  tsx: 'tsx',
  javascript: 'javascript',
  jsx: 'tsx',
  python: 'python',
  go: 'go',
  rust: 'rust',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
};

export function detectLanguageByExtension(repoPath: string): string {
  return EXTENSION_LANGUAGE_MAP[getExtension(repoPath)] ?? 'text';
}

export function getWasmGrammarForPath(repoPath: string): SupportedWasmLanguage | null {
  const language = detectLanguageByExtension(repoPath);
  return LANGUAGE_TO_WASM_GRAMMAR[language] ?? null;
}

export function countLines(content: string): number {
  if (!content) {
    return 0;
  }
  let lines = 1;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      lines += 1;
    }
  }
  return content.endsWith('\n') ? lines - 1 : lines;
}

function isWithinSelectedPackages(
  repoPath: string,
  selectedPackages: readonly string[],
): boolean {
  for (const pkg of selectedPackages) {
    const normalized = pkg.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+|\/+$/g, '');
    if (!normalized || normalized === '.') {
      return true;
    }
    if (repoPath === normalized || repoPath.startsWith(`${normalized}/`)) {
      return true;
    }
  }
  return false;
}

function isExcludedByUser(repoPath: string, excludedPaths: readonly string[]): boolean {
  for (const entry of excludedPaths) {
    const normalized = entry.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+|\/+$/g, '');
    if (!normalized) {
      continue;
    }
    if (repoPath === normalized || repoPath.startsWith(`${normalized}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * Applies `.gitignore`, noise, binary, minified, generated, test, size,
 * user exclusion, and monorepo package selection filters to raw repo files.
 */
export function filterRepoFiles(
  files: readonly RawRepoFile[],
  options: IngestionFilterOptions = {},
): FilterRepoFilesResult {
  const maxFileSizeBytes = (options.maxFileSizeKb ?? DEFAULT_MAX_FILE_SIZE_KB) * 1024;
  const monorepoPackages = detectMonorepoPackages(files);

  const collectedGitignores = [...(options.gitignoreContents ?? [])];
  for (const file of files) {
    try {
      const normalized = normalizeRepoPath(file.path);
      if (getBasename(normalized) === '.gitignore' && !getIgnoredDirectorySegment(normalized)) {
        const baseDir = getDirname(normalized);
        const alreadyLoaded = collectedGitignores.some(
          (entry) => entry.baseDir === baseDir && entry.content === file.content,
        );
        if (!alreadyLoaded) {
          collectedGitignores.push({ baseDir, content: file.content });
        }
      }
    } catch {
      // Handled below as unsafe_path.
    }
  }

  const gitignoreRules = collectedGitignores.flatMap((entry) =>
    parseGitignore(entry.content, entry.baseDir),
  );
  const isGitignored = createGitignoreMatcher(gitignoreRules);

  const includedFiles: RawRepoFile[] = [];
  const skipped: SkippedFileEntry[] = [];
  const skippedDirs = new Set<string>();
  const hasPackageSelection =
    options.selectedPackages !== undefined && options.selectedPackages.length > 0;
  const selectedPackages = options.selectedPackages ?? [];
  const excludedPaths = options.excludedPaths ?? [];

  for (const file of files) {
    let normalizedPath: string;
    try {
      normalizedPath = normalizeRepoPath(file.path);
    } catch {
      skipped.push({ path: file.path, reason: 'unsafe_path' });
      continue;
    }

    const ignoredDir = getIgnoredDirectorySegment(normalizedPath);
    if (ignoredDir) {
      skippedDirs.add(ignoredDir);
      skipped.push({ path: normalizedPath, reason: 'ignored_dir' });
      continue;
    }

    if (getBasename(normalizedPath) === '.gitignore') {
      skipped.push({ path: normalizedPath, reason: 'noise_file' });
      continue;
    }

    if (isNoiseFilePath(normalizedPath)) {
      skipped.push({ path: normalizedPath, reason: 'noise_file' });
      continue;
    }

    if (isLockfilePath(normalizedPath)) {
      skipped.push({ path: normalizedPath, reason: 'lockfile' });
      continue;
    }

    if (isGitignored(normalizedPath, false)) {
      skipped.push({ path: normalizedPath, reason: 'gitignore' });
      continue;
    }

    if (isExcludedByUser(normalizedPath, excludedPaths)) {
      skipped.push({ path: normalizedPath, reason: 'user_excluded' });
      continue;
    }

    if (hasPackageSelection && !isWithinSelectedPackages(normalizedPath, selectedPackages)) {
      skipped.push({ path: normalizedPath, reason: 'package_excluded' });
      continue;
    }

    if (isBinaryExtension(normalizedPath) || isBinaryText(file.content)) {
      skipped.push({ path: normalizedPath, reason: 'binary' });
      continue;
    }

    if (file.sizeBytes > maxFileSizeBytes) {
      skipped.push({ path: normalizedPath, reason: 'too_large' });
      continue;
    }

    if (isMinifiedFile(normalizedPath, file.content)) {
      skipped.push({ path: normalizedPath, reason: 'minified' });
      continue;
    }

    if (options.skipGenerated && isGeneratedFile(normalizedPath, file.content)) {
      skipped.push({ path: normalizedPath, reason: 'generated' });
      continue;
    }

    if (options.skipTests && isTestFilePath(normalizedPath)) {
      skipped.push({ path: normalizedPath, reason: 'test_file' });
      continue;
    }

    includedFiles.push(
      normalizedPath === file.path ? file : { ...file, path: normalizedPath },
    );
  }

  return {
    includedFiles,
    skipped,
    skippedDirs: Array.from(skippedDirs).sort(),
    monorepoPackages,
  };
}

/**
 * Computes a live pre-index budget estimate reacting dynamically to filter options.
 */
export function estimateIndexBudget(
  files: readonly RawRepoFile[],
  options: IngestionFilterOptions = {},
): IndexBudgetEstimate {
  const { includedFiles, skipped, skippedDirs, monorepoPackages } = filterRepoFiles(files, options);
  const languageCounts: Record<string, number> = {};
  const grammarSet = new Set<SupportedWasmLanguage>();
  const fileSizes: LargestFileEntry[] = [];
  let estimatedLoc = 0;

  for (const file of includedFiles) {
    const language = detectLanguageByExtension(file.path);
    languageCounts[language] = (languageCounts[language] ?? 0) + 1;

    const grammar = getWasmGrammarForPath(file.path);
    if (grammar) {
      grammarSet.add(grammar);
    }

    const lineCount = countLines(file.content);
    estimatedLoc += lineCount;
    fileSizes.push({
      path: file.path,
      sizeBytes: file.sizeBytes,
      lineCount,
      language,
    });
  }

  fileSizes.sort((a, b) => b.sizeBytes - a.sizeBytes || (a.path < b.path ? -1 : 1));
  const wasmGrammarsNeeded = Array.from(grammarSet).sort();
  const estimatedParseTimeMs =
    includedFiles.length === 0
      ? 0
      : wasmGrammarsNeeded.length * 45 + includedFiles.length * 4 + Math.round(estimatedLoc * 0.04);

  return {
    totalFiles: files.length,
    includedFiles: includedFiles.length,
    skippedFiles: skipped.length,
    languageCounts,
    estimatedLoc,
    largestFiles: fileSizes.slice(0, 10),
    skippedDirs,
    wasmGrammarsNeeded,
    estimatedParseTimeMs,
    monorepoPackages,
  };
}
