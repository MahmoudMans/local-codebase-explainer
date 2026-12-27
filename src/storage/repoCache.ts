import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { RepoIndex } from '@/types';

export const REPO_CACHE_DB_NAME = 'local-codebase-explainer';
export const REPO_CACHE_DB_VERSION = 1;
export const REPOS_STORE_NAME = 'repos';
export const SUMMARIES_STORE_NAME = 'summaries';

export interface CachedRepoRecord {
  repoId: string;
  rootFingerprint: string;
  index: RepoIndex;
  fileContents: Record<string, string>;
  oramaSnapshot?: unknown;
  updatedAt: number;
}

export interface CachedRepoSummary {
  repoId: string;
  name: string;
  rootFingerprint: string;
  totalFiles: number;
  totalLines: number;
  languageCounts: Record<string, number>;
  frameworksDetected: string[];
  findingCount: number;
  indexedAt: number;
  updatedAt: number;
}

export interface SaveRepoCacheInput {
  index: RepoIndex;
  fileContents: Record<string, string>;
  oramaSnapshot?: unknown;
  updatedAt?: number;
}

interface RepoCacheSchema extends DBSchema {
  repos: {
    key: string;
    value: CachedRepoRecord;
    indexes: {
      'by-fingerprint': string;
      'by-updatedAt': number;
    };
  };
  summaries: {
    key: string;
    value: CachedRepoSummary;
    indexes: {
      'by-fingerprint': string;
      'by-updatedAt': number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<RepoCacheSchema>> | null = null;

function openRepoCacheDb(): Promise<IDBPDatabase<RepoCacheSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<RepoCacheSchema>(REPO_CACHE_DB_NAME, REPO_CACHE_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(REPOS_STORE_NAME)) {
          const reposStore = db.createObjectStore(REPOS_STORE_NAME, { keyPath: 'repoId' });
          reposStore.createIndex('by-fingerprint', 'rootFingerprint');
          reposStore.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains(SUMMARIES_STORE_NAME)) {
          const summariesStore = db.createObjectStore(SUMMARIES_STORE_NAME, {
            keyPath: 'repoId',
          });
          summariesStore.createIndex('by-fingerprint', 'rootFingerprint');
          summariesStore.createIndex('by-updatedAt', 'updatedAt');
        }
      },
      terminated() {
        dbPromise = null;
      },
    }).catch((err: unknown) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

function buildSummary(record: CachedRepoRecord): CachedRepoSummary {
  const { index, updatedAt } = record;
  return {
    repoId: record.repoId,
    name: index.name,
    rootFingerprint: record.rootFingerprint,
    totalFiles: index.totalFiles,
    totalLines: index.totalLines,
    languageCounts: { ...index.languageCounts },
    frameworksDetected: [...index.frameworksDetected],
    findingCount: index.preScanFindings.length,
    indexedAt: index.indexedAt,
    updatedAt,
  };
}

/**
 * Persists a full repository index record and its lightweight switcher summary
 * atomically in IndexedDB.
 */
export async function saveRepoCache(input: SaveRepoCacheInput): Promise<CachedRepoRecord> {
  const record: CachedRepoRecord = {
    repoId: input.index.repoId,
    rootFingerprint: input.index.rootFingerprint,
    index: input.index,
    fileContents: input.fileContents,
    updatedAt: input.updatedAt ?? Date.now(),
    ...(input.oramaSnapshot !== undefined ? { oramaSnapshot: input.oramaSnapshot } : {}),
  };

  const summary = buildSummary(record);
  const db = await openRepoCacheDb();
  const tx = db.transaction([REPOS_STORE_NAME, SUMMARIES_STORE_NAME], 'readwrite');
  await Promise.all([
    tx.objectStore(REPOS_STORE_NAME).put(record),
    tx.objectStore(SUMMARIES_STORE_NAME).put(summary),
    tx.done,
  ]);
  return record;
}

/**
 * Loads a cached repository record by `repoId`.
 */
export async function loadRepoCache(repoId: string): Promise<CachedRepoRecord | undefined> {
  const db = await openRepoCacheDb();
  return db.get(REPOS_STORE_NAME, repoId);
}

/**
 * Loads the most recently updated cached repository matching `rootFingerprint`.
 */
export async function loadRepoByFingerprint(
  rootFingerprint: string,
): Promise<CachedRepoRecord | undefined> {
  const db = await openRepoCacheDb();
  const matches = await db.getAllFromIndex(REPOS_STORE_NAME, 'by-fingerprint', rootFingerprint);
  if (matches.length === 0) {
    return undefined;
  }
  matches.sort((a, b) => b.updatedAt - a.updatedAt);
  return matches[0];
}

/**
 * Lists lightweight cached repository summaries sorted by `updatedAt` descending
 * for the fast multi-repo switcher.
 */
export async function listCachedRepos(): Promise<CachedRepoSummary[]> {
  const db = await openRepoCacheDb();
  const summaries = await db.getAll(SUMMARIES_STORE_NAME);
  summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  return summaries;
}

/**
 * Deletes a single repository's full cache record and summary atomically.
 */
export async function deleteRepoCache(repoId: string): Promise<void> {
  const db = await openRepoCacheDb();
  const tx = db.transaction([REPOS_STORE_NAME, SUMMARIES_STORE_NAME], 'readwrite');
  await Promise.all([
    tx.objectStore(REPOS_STORE_NAME).delete(repoId),
    tx.objectStore(SUMMARIES_STORE_NAME).delete(repoId),
    tx.done,
  ]);
}

/**
 * 1-click Purge Repo Cache (`US-3.43`): clears all object stores in the cache DB.
 */
export async function purgeAllRepoCaches(): Promise<void> {
  const db = await openRepoCacheDb();
  const storeNames = Array.from(db.objectStoreNames);
  if (storeNames.length === 0) {
    return;
  }
  const tx = db.transaction(storeNames, 'readwrite');
  await Promise.all([...storeNames.map((name) => tx.objectStore(name).clear()), tx.done]);
}

/**
 * Closes and clears the cached IndexedDB connection handle.
 */
export async function closeRepoCacheDb(): Promise<void> {
  if (!dbPromise) {
    return;
  }
  const db = await dbPromise;
  db.close();
  dbPromise = null;
}
