import type { UnzipFileInfo } from 'fflate';
import { getSampleRepo } from '@/samples';
import type { RawRepoFile } from '@/types';
import {
  DEFAULT_MAX_FILE_SIZE_KB,
  estimateIndexBudget,
  filterRepoFiles,
  type IndexBudgetEstimate,
  type IngestionFilterOptions,
  type SkippedFileEntry,
} from './budget';
import {
  createGitignoreMatcher,
  getIgnoredDirectorySegment,
  isBinaryBytes,
  isBinaryExtension,
  isGeneratedFile,
  isIgnoredDirectoryName,
  isLockfilePath,
  isMinifiedFile,
  isNoiseFilePath,
  isTestFilePath,
  parseGitignore,
} from './filters';
import { computeRootFingerprint } from './hashing';
import type { MonorepoPackage } from './monorepo';
import {
  detectCommonRootFolder,
  getBasename,
  getDirname,
  normalizeRepoPath,
} from './paths';

export const DEFAULT_MAX_UNCOMPRESSED_ZIP_BYTES = 100 * 1024 * 1024; // 100 MB

export interface ReadOnlyFileLike {
  readonly size: number;
  readonly lastModified?: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ReadOnlyFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<ReadOnlyFileLike>;
}

export interface ReadOnlyDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<ReadOnlyDirectoryHandle | ReadOnlyFileHandle>;
}

export interface ZipIngestionOptions extends IngestionFilterOptions {
  /** Maximum cumulative uncompressed size allowed across accepted ZIP entries (default: 100 MB). */
  maxTotalUncompressedBytes?: number;
}

export interface IngestedRepo {
  repoId: string;
  name: string;
  rootFingerprint: string;
  files: RawRepoFile[];
  skippedFiles: SkippedFileEntry[];
  skippedDirs: string[];
  budget: IndexBudgetEstimate;
  monorepoPackages: MonorepoPackage[];
  gitignoreContents: Array<{ baseDir: string; content: string }>;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

function slugifyRepoName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'repo';
}

function stripArchiveExtension(archiveName: string): string {
  return archiveName.replace(/\.zip$/i, '').trim() || 'archive';
}

function mergeSkippedDirs(a: readonly string[], b: readonly string[]): string[] {
  return Array.from(new Set([...a, ...b])).sort();
}

async function finalizeIngestedRepo(params: {
  name: string;
  repoIdOverride?: string;
  rawFiles: RawRepoFile[];
  preSkippedFiles: SkippedFileEntry[];
  preSkippedDirs: string[];
  gitignoreContents: Array<{ baseDir: string; content: string }>;
  options: IngestionFilterOptions;
}): Promise<IngestedRepo> {
  const filterOptions: IngestionFilterOptions = {
    ...params.options,
    gitignoreContents: [
      ...(params.options.gitignoreContents ?? []),
      ...params.gitignoreContents,
    ],
  };

  const filtered = filterRepoFiles(params.rawFiles, filterOptions);
  const budget = estimateIndexBudget(params.rawFiles, filterOptions);
  const skippedDirs = mergeSkippedDirs(params.preSkippedDirs, filtered.skippedDirs);
  const skippedFiles = [...params.preSkippedFiles, ...filtered.skipped];
  const mergedBudget: IndexBudgetEstimate = {
    ...budget,
    totalFiles: params.preSkippedFiles.length + budget.totalFiles,
    skippedFiles: skippedFiles.length,
    skippedDirs,
  };

  const rootFingerprint = await computeRootFingerprint(filtered.includedFiles);
  const repoId =
    params.repoIdOverride ?? `${slugifyRepoName(params.name)}-${rootFingerprint.slice(0, 12)}`;

  return {
    repoId,
    name: params.name,
    rootFingerprint,
    files: filtered.includedFiles,
    skippedFiles,
    skippedDirs,
    budget: mergedBudget,
    monorepoPackages: filtered.monorepoPackages,
    gitignoreContents: params.gitignoreContents,
  };
}

/**
 * Strictly read-only directory walker over `FileSystemDirectoryHandle`.
 * Uses only `values()` and `getFile()` — never mutates files on disk.
 */
export async function ingestDirectoryHandle(
  dirHandle: ReadOnlyDirectoryHandle,
  options: IngestionFilterOptions = {},
): Promise<IngestedRepo> {
  const maxFileSizeBytes = (options.maxFileSizeKb ?? DEFAULT_MAX_FILE_SIZE_KB) * 1024;
  const rawFiles: RawRepoFile[] = [];
  const preSkippedFiles: SkippedFileEntry[] = [];
  const preSkippedDirs: string[] = [];
  const gitignoreContents: Array<{ baseDir: string; content: string }> = [
    ...(options.gitignoreContents ?? []),
  ];

  async function walk(handle: ReadOnlyDirectoryHandle, currentDir: string): Promise<void> {
    const fileHandles: Array<{ path: string; handle: ReadOnlyFileHandle }> = [];
    const subDirs: Array<{ path: string; handle: ReadOnlyDirectoryHandle }> = [];

    for await (const entry of handle.values()) {
      const candidatePath = currentDir ? `${currentDir}/${entry.name}` : entry.name;
      let normalizedPath: string;
      try {
        normalizedPath = normalizeRepoPath(candidatePath);
      } catch {
        preSkippedFiles.push({ path: candidatePath, reason: 'unsafe_path' });
        continue;
      }

      if (entry.kind === 'directory') {
        if (isIgnoredDirectoryName(entry.name)) {
          preSkippedDirs.push(normalizedPath);
          continue;
        }
        subDirs.push({ path: normalizedPath, handle: entry });
      } else {
        fileHandles.push({ path: normalizedPath, handle: entry });
      }
    }

    // Load `.gitignore` in this directory first so sibling entries respect it immediately.
    const gitignoreEntry = fileHandles.find((entry) => getBasename(entry.path) === '.gitignore');
    if (gitignoreEntry) {
      const file = await gitignoreEntry.handle.getFile();
      if (file.size <= maxFileSizeBytes) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!isBinaryBytes(bytes)) {
          gitignoreContents.push({
            baseDir: getDirname(gitignoreEntry.path),
            content: utf8Decoder.decode(bytes),
          });
        }
      }
    }

    const isGitignored = createGitignoreMatcher(
      gitignoreContents.flatMap((entry) => parseGitignore(entry.content, entry.baseDir)),
    );

    for (const fileEntry of fileHandles) {
      const { path, handle: fileHandle } = fileEntry;
      if (getBasename(path) === '.gitignore') {
        continue;
      }
      if (isNoiseFilePath(path)) {
        preSkippedFiles.push({ path, reason: 'noise_file' });
        continue;
      }
      if (isLockfilePath(path)) {
        preSkippedFiles.push({ path, reason: 'lockfile' });
        continue;
      }
      if (isGitignored(path, false)) {
        preSkippedFiles.push({ path, reason: 'gitignore' });
        continue;
      }
      if (isBinaryExtension(path)) {
        preSkippedFiles.push({ path, reason: 'binary' });
        continue;
      }
      if (isMinifiedFile(path)) {
        preSkippedFiles.push({ path, reason: 'minified' });
        continue;
      }
      if (options.skipTests && isTestFilePath(path)) {
        preSkippedFiles.push({ path, reason: 'test_file' });
        continue;
      }
      if (options.skipGenerated && isGeneratedFile(path)) {
        preSkippedFiles.push({ path, reason: 'generated' });
        continue;
      }

      const file = await fileHandle.getFile();
      if (file.size > maxFileSizeBytes) {
        preSkippedFiles.push({ path, reason: 'too_large' });
        continue;
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isBinaryBytes(bytes)) {
        preSkippedFiles.push({ path, reason: 'binary' });
        continue;
      }

      rawFiles.push({
        path,
        content: utf8Decoder.decode(bytes),
        sizeBytes: bytes.byteLength,
        mtimeMs: file.lastModified,
      });
    }

    for (const subDir of subDirs) {
      if (isGitignored(subDir.path, true)) {
        preSkippedDirs.push(subDir.path);
        continue;
      }
      await walk(subDir.handle, subDir.path);
    }
  }

  await walk(dirHandle, '');

  return finalizeIngestedRepo({
    name: dirHandle.name || 'folder',
    rawFiles,
    preSkippedFiles,
    preSkippedDirs,
    gitignoreContents,
    options,
  });
}

/**
 * Extracts a `.zip` archive asynchronously via `fflate.unzip`, filtering ignored dirs,
 * lockfiles, binaries, oversized files, and traversal entries BEFORE decompression.
 * Enforces a cumulative uncompressed byte cap to guard against zip bombs.
 */
export async function ingestZipArchive(
  zipBytes: Uint8Array,
  archiveName: string,
  options: ZipIngestionOptions = {},
): Promise<IngestedRepo> {
  const maxFileSizeBytes = (options.maxFileSizeKb ?? DEFAULT_MAX_FILE_SIZE_KB) * 1024;
  const maxTotalUncompressedBytes =
    options.maxTotalUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_ZIP_BYTES;

  const entryMeta = new Map<string, { normalizedPath: string; mtimeMs: number }>();
  const rawSkipped: SkippedFileEntry[] = [];
  const rawSkippedDirs = new Set<string>();
  const validNormalizedPaths: string[] = [];

  let projectedUncompressedBytes = 0;
  let zipBombExceeded = false;

  const { unzip } = await import('fflate');

  const extracted = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(
      zipBytes,
      {
        filter(info: UnzipFileInfo): boolean {
          if (zipBombExceeded) {
            return false;
          }

          if (info.name.endsWith('/')) {
            return false;
          }

          let normalizedPath: string;
          try {
            normalizedPath = normalizeRepoPath(info.name);
          } catch {
            rawSkipped.push({ path: info.name, reason: 'unsafe_path' });
            return false;
          }

          validNormalizedPaths.push(normalizedPath);

          const ignoredDir = getIgnoredDirectorySegment(normalizedPath);
          if (ignoredDir) {
            rawSkippedDirs.add(ignoredDir);
            rawSkipped.push({ path: normalizedPath, reason: 'ignored_dir' });
            return false;
          }

          if (isNoiseFilePath(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'noise_file' });
            return false;
          }

          if (isLockfilePath(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'lockfile' });
            return false;
          }

          if (isBinaryExtension(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'binary' });
            return false;
          }

          if (isMinifiedFile(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'minified' });
            return false;
          }

          if (options.skipTests && isTestFilePath(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'test_file' });
            return false;
          }

          if (options.skipGenerated && isGeneratedFile(normalizedPath)) {
            rawSkipped.push({ path: normalizedPath, reason: 'generated' });
            return false;
          }

          if (info.originalSize > maxFileSizeBytes) {
            rawSkipped.push({ path: normalizedPath, reason: 'too_large' });
            return false;
          }

          projectedUncompressedBytes += Math.max(0, info.originalSize);
          if (projectedUncompressedBytes > maxTotalUncompressedBytes) {
            zipBombExceeded = true;
            return false;
          }

          entryMeta.set(info.name, {
            normalizedPath,
            mtimeMs: info.mtime ? info.mtime.getTime() : 0,
          });
          return true;
        },
      },
      (err, data) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(data);
      },
    );
  });

  if (zipBombExceeded) {
    throw new Error(
      `ZIP archive exceeds maximum allowed uncompressed size limit (${maxTotalUncompressedBytes} bytes).`,
    );
  }

  let actualUncompressedBytes = 0;
  for (const bytes of Object.values(extracted)) {
    actualUncompressedBytes += bytes.byteLength;
    if (actualUncompressedBytes > maxTotalUncompressedBytes) {
      throw new Error(
        `ZIP archive exceeds maximum allowed uncompressed size limit (${maxTotalUncompressedBytes} bytes).`,
      );
    }
  }

  const commonRoot = detectCommonRootFolder(validNormalizedPaths);
  const stripRoot = (path: string): string =>
    commonRoot && path.startsWith(`${commonRoot}/`) ? path.slice(commonRoot.length + 1) : path;

  const rawFiles: RawRepoFile[] = [];
  const preSkippedFiles: SkippedFileEntry[] = rawSkipped.map((entry) =>
    entry.reason === 'unsafe_path' ? entry : { ...entry, path: stripRoot(entry.path) },
  );
  const preSkippedDirs = Array.from(rawSkippedDirs).map(stripRoot);
  const gitignoreContents: Array<{ baseDir: string; content: string }> = [];

  for (const [rawName, bytes] of Object.entries(extracted)) {
    const meta = entryMeta.get(rawName);
    if (!meta) {
      continue;
    }

    const finalPath = stripRoot(meta.normalizedPath);
    if (isBinaryBytes(bytes)) {
      preSkippedFiles.push({ path: finalPath, reason: 'binary' });
      continue;
    }

    const content = utf8Decoder.decode(bytes);
    if (getBasename(finalPath) === '.gitignore') {
      gitignoreContents.push({ baseDir: getDirname(finalPath), content });
      continue;
    }

    rawFiles.push({
      path: finalPath,
      content,
      sizeBytes: bytes.byteLength,
      mtimeMs: meta.mtimeMs,
    });
  }

  return finalizeIngestedRepo({
    name: stripArchiveExtension(archiveName),
    rawFiles,
    preSkippedFiles,
    preSkippedDirs,
    gitignoreContents,
    options,
  });
}

/**
 * Ingests a pasted code snippet as a single-file virtual repository.
 */
export async function ingestSnippet(
  code: string,
  filename = 'snippet.ts',
): Promise<IngestedRepo> {
  const normalizedPath = normalizeRepoPath(filename);
  const bytes = utf8Encoder.encode(code);
  if (isBinaryBytes(bytes)) {
    throw new Error('Snippet content appears to be binary and cannot be indexed as text.');
  }

  const rawFiles: RawRepoFile[] = [
    {
      path: normalizedPath,
      content: code,
      sizeBytes: bytes.byteLength,
    },
  ];

  const baseName = stripArchiveExtension(getBasename(normalizedPath)) || 'snippet';
  const rootFingerprint = await computeRootFingerprint(rawFiles);

  return finalizeIngestedRepo({
    name: baseName,
    repoIdOverride: `snippet-${rootFingerprint.slice(0, 12)}`,
    rawFiles,
    preSkippedFiles: [],
    preSkippedDirs: [],
    gitignoreContents: [],
    options: {},
  });
}

/**
 * Ingests one of the built-in zero-install sample repositories from `@/samples`.
 */
export async function ingestSampleRepo(
  sampleId: string,
  options: IngestionFilterOptions = {},
): Promise<IngestedRepo> {
  const sample = getSampleRepo(sampleId);
  if (!sample) {
    throw new Error(`Unknown sample repository: "${sampleId}"`);
  }

  const rawFiles: RawRepoFile[] = sample.files.map((file) => ({
    path: file.path,
    content: file.content,
    sizeBytes: utf8Encoder.encode(file.content).byteLength,
  }));

  return finalizeIngestedRepo({
    name: sample.name,
    repoIdOverride: `sample:${sample.id}`,
    rawFiles,
    preSkippedFiles: [],
    preSkippedDirs: [],
    gitignoreContents: [],
    options,
  });
}
