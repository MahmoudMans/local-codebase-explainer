import { beforeEach, describe, expect, it } from 'vitest';
import type { RepoIndex } from '@/types';
import {
  deleteRepoCache,
  listCachedRepos,
  loadRepoByFingerprint,
  loadRepoCache,
  purgeAllRepoCaches,
  saveRepoCache,
} from './repoCache';

function makeIndex(overrides: Partial<RepoIndex> & { repoId: string; name: string; rootFingerprint: string }): RepoIndex {
  return {
    indexedAt: 1000,
    totalFiles: 3,
    totalLines: 120,
    languageCounts: { typescript: 3 },
    frameworksDetected: ['Vite'],
    files: {},
    symbols: {},
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
    ...overrides,
  };
}

describe('IndexedDB repoCache', () => {
  beforeEach(async () => {
    await purgeAllRepoCaches();
  });

  it('saves and loads full CachedRepoRecord including fileContents and oramaSnapshot', async () => {
    const index = makeIndex({
      repoId: 'sample:mini-api',
      name: 'mini-api',
      rootFingerprint: 'fp-mini-1',
    });

    const saved = await saveRepoCache({
      index,
      fileContents: { 'src/index.ts': 'export const ok = true;\n' },
      oramaSnapshot: { version: 1, docs: ['d1'] },
      updatedAt: 2000,
    });

    expect(saved.updatedAt).toBe(2000);
    const loaded = await loadRepoCache('sample:mini-api');
    expect(loaded).toEqual({
      repoId: 'sample:mini-api',
      rootFingerprint: 'fp-mini-1',
      index,
      fileContents: { 'src/index.ts': 'export const ok = true;\n' },
      oramaSnapshot: { version: 1, docs: ['d1'] },
      updatedAt: 2000,
    });
  });

  it('lists multi-repo summaries sorted by most recently updated', async () => {
    await saveRepoCache({
      index: makeIndex({
        repoId: 'sample:mini-api',
        name: 'mini-api',
        rootFingerprint: 'fp-1',
        totalFiles: 15,
      }),
      fileContents: {},
      updatedAt: 1000,
    });
    await saveRepoCache({
      index: makeIndex({
        repoId: 'sample:py-service',
        name: 'py-service',
        rootFingerprint: 'fp-2',
        totalFiles: 10,
        languageCounts: { python: 9, toml: 1 },
      }),
      fileContents: {},
      updatedAt: 3000,
    });

    const summaries = await listCachedRepos();
    expect(summaries.map((s) => s.repoId)).toEqual(['sample:py-service', 'sample:mini-api']);
    expect(summaries[0]?.totalFiles).toBe(10);
    expect(summaries[1]?.totalFiles).toBe(15);
  });

  it('loads cached repo by rootFingerprint and returns latest if multiple share fingerprint', async () => {
    await saveRepoCache({
      index: makeIndex({
        repoId: 'repo-old',
        name: 'old',
        rootFingerprint: 'shared-fp',
      }),
      fileContents: { 'a.ts': 'old' },
      updatedAt: 100,
    });
    await saveRepoCache({
      index: makeIndex({
        repoId: 'repo-new',
        name: 'new',
        rootFingerprint: 'shared-fp',
      }),
      fileContents: { 'a.ts': 'new' },
      updatedAt: 200,
    });

    const matched = await loadRepoByFingerprint('shared-fp');
    expect(matched?.repoId).toBe('repo-new');
    expect(matched?.fileContents['a.ts']).toBe('new');
    expect(await loadRepoByFingerprint('missing-fp')).toBeUndefined();
  });

  it('deletes a single repo from both repos and summaries stores', async () => {
    await saveRepoCache({
      index: makeIndex({ repoId: 'r1', name: 'one', rootFingerprint: 'fp1' }),
      fileContents: {},
      updatedAt: 100,
    });
    await saveRepoCache({
      index: makeIndex({ repoId: 'r2', name: 'two', rootFingerprint: 'fp2' }),
      fileContents: {},
      updatedAt: 200,
    });

    await deleteRepoCache('r1');
    expect(await loadRepoCache('r1')).toBeUndefined();
    expect(await loadRepoCache('r2')).toBeDefined();
    expect((await listCachedRepos()).map((s) => s.repoId)).toEqual(['r2']);
  });

  it('purges all records across all stores via purgeAllRepoCaches', async () => {
    await saveRepoCache({
      index: makeIndex({ repoId: 'r1', name: 'one', rootFingerprint: 'fp1' }),
      fileContents: { 'src/a.ts': 'secret' },
      oramaSnapshot: { idx: true },
      updatedAt: 100,
    });
    await saveRepoCache({
      index: makeIndex({ repoId: 'r2', name: 'two', rootFingerprint: 'fp2' }),
      fileContents: { 'src/b.ts': 'secret2' },
      updatedAt: 200,
    });

    await purgeAllRepoCaches();
    expect(await loadRepoCache('r1')).toBeUndefined();
    expect(await loadRepoCache('r2')).toBeUndefined();
    expect(await loadRepoByFingerprint('fp1')).toBeUndefined();
    expect(await listCachedRepos()).toEqual([]);
  });
});
