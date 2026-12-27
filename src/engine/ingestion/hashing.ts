import type { RawRepoFile, RepoIndex } from '@/types';
import { normalizeRepoPath } from './paths';

export interface IncrementalFileDiff {
  added: RawRepoFile[];
  modified: RawRepoFile[];
  unchanged: RawRepoFile[];
  removed: string[];
}

const textEncoder = new TextEncoder();

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bytesToHex(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    const byte = view[i] ?? 0;
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes a lowercase hex SHA-256 digest for UTF-8 text using Web Crypto.
 * Works identically in browsers, module Web Workers, and Node.js.
 */
export async function computeSha256Hex(content: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle.digest API is unavailable in this environment.');
  }
  const encoded = textEncoder.encode(content);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(digest);
}

/**
 * Computes a fast deterministic order-independent fingerprint over sorted
 * normalized file paths, byte sizes, and modification timestamps.
 */
export async function computeRootFingerprint(files: readonly RawRepoFile[]): Promise<string> {
  const lines = files
    .map((file) => {
      const path = normalizeRepoPath(file.path);
      return `${path}\0${file.sizeBytes}\0${file.mtimeMs ?? 0}`;
    })
    .sort(compareCodeUnits);

  return computeSha256Hex(lines.join('\n'));
}

/**
 * Compares incoming repository files against a previous `RepoIndex` via SHA-256
 * to determine added, modified, unchanged, and removed files for incremental re-sync.
 */
export async function computeIncrementalDiff(
  newFiles: readonly RawRepoFile[],
  previousIndex: RepoIndex,
): Promise<IncrementalFileDiff> {
  const added: RawRepoFile[] = [];
  const modified: RawRepoFile[] = [];
  const unchanged: RawRepoFile[] = [];
  const seenPaths = new Set<string>();

  const hashedEntries = await Promise.all(
    newFiles.map(async (file) => {
      const normalizedPath = normalizeRepoPath(file.path);
      const sha256 = await computeSha256Hex(file.content);
      const normalizedFile = normalizedPath === file.path ? file : { ...file, path: normalizedPath };
      return { normalizedPath, normalizedFile, sha256 };
    }),
  );

  for (const { normalizedPath, normalizedFile, sha256 } of hashedEntries) {
    seenPaths.add(normalizedPath);
    const previous = previousIndex.files[normalizedPath];
    if (!previous) {
      added.push(normalizedFile);
    } else if (previous.sha256 === sha256) {
      unchanged.push(normalizedFile);
    } else {
      modified.push(normalizedFile);
    }
  }

  const removed = Object.keys(previousIndex.files)
    .filter((path) => !seenPaths.has(path))
    .sort(compareCodeUnits);

  return { added, modified, unchanged, removed };
}
