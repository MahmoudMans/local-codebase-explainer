import { describe, expect, it } from 'vitest';
import { getSampleRepo } from '@/samples';
import type { IndexedFile, RawRepoFile, RepoIndex } from '@/types';
import { computeIncrementalDiff, computeRootFingerprint, computeSha256Hex } from './hashing';

async function buildMockIndex(files: RawRepoFile[]): Promise<RepoIndex> {
  const indexedFiles: Record<string, IndexedFile> = {};
  for (const file of files) {
    indexedFiles[file.path] = {
      path: file.path,
      language: 'typescript',
      sizeBytes: file.sizeBytes,
      lineCount: file.content.split('\n').length,
      sha256: await computeSha256Hex(file.content),
      isTestFile: false,
      isEntryPoint: file.path === 'src/index.ts',
      symbolIds: [],
      exportNames: [],
      importsRaw: [],
      fanIn: 0,
      fanOut: 0,
      hubScore: 0,
      maxFunctionComplexity: 1,
      skeletonText: '',
    };
  }
  return {
    repoId: 'mini-api-test',
    name: 'mini-api',
    rootFingerprint: await computeRootFingerprint(files),
    indexedAt: 1000,
    totalFiles: files.length,
    totalLines: 100,
    languageCounts: { typescript: files.length },
    frameworksDetected: [],
    files: indexedFiles,
    symbols: {},
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

describe('hashing and incremental diff', () => {
  it('computes standard lowercase SHA-256 hex digests', async () => {
    expect(await computeSha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await computeSha256Hex('hello')).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
  });

  it('computes deterministic order-independent root fingerprints', async () => {
    const a: RawRepoFile = { path: 'src/a.ts', content: 'a', sizeBytes: 1, mtimeMs: 10 };
    const b: RawRepoFile = { path: 'src/b.ts', content: 'b', sizeBytes: 1, mtimeMs: 20 };
    const fp1 = await computeRootFingerprint([a, b]);
    const fp2 = await computeRootFingerprint([b, a]);
    expect(fp1).toBe(fp2);

    const fpChangedSize = await computeRootFingerprint([a, { ...b, sizeBytes: 2 }]);
    expect(fpChangedSize).not.toBe(fp1);

    const fpChangedMtime = await computeRootFingerprint([a, { ...b, mtimeMs: 21 }]);
    expect(fpChangedMtime).not.toBe(fp1);
  });

  it('detects added, modified, unchanged, and removed files via SHA-256', async () => {
    const enc = new TextEncoder();
    const miniApi = getSampleRepo('mini-api');
    if (!miniApi) {
      throw new Error('mini-api sample missing');
    }
    const baseFiles: RawRepoFile[] = miniApi.files.map((f) => ({
      path: f.path,
      content: f.content,
      sizeBytes: enc.encode(f.content).byteLength,
    }));
    const previousIndex = await buildMockIndex(baseFiles);

    const removedPath = 'src/utils/legacy.ts';
    const modifiedPath = 'src/auth/jwt.ts';
    const addedFile: RawRepoFile = {
      path: 'src/services/auditLog.ts',
      content: 'export function logAudit(msg: string) { return msg; }\n',
      sizeBytes: enc.encode('export function logAudit(msg: string) { return msg; }\n').byteLength,
    };

    const nextFiles: RawRepoFile[] = baseFiles
      .filter((f) => f.path !== removedPath)
      .map((f) =>
        f.path === modifiedPath
          ? {
              ...f,
              content: `${f.content}\n// updated\n`,
              sizeBytes: enc.encode(`${f.content}\n// updated\n`).byteLength,
            }
          : f,
      );
    nextFiles.push(addedFile);

    const diff = await computeIncrementalDiff(nextFiles, previousIndex);
    expect(diff.added.map((f) => f.path)).toEqual(['src/services/auditLog.ts']);
    expect(diff.modified.map((f) => f.path)).toEqual([modifiedPath]);
    expect(diff.removed).toEqual([removedPath]);
    expect(diff.unchanged.length).toBe(baseFiles.length - 2);
  });
});
