import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AgentThread } from './types';

export const THREAD_DB_NAME = 'local-codebase-explainer-threads';
export const THREAD_DB_VERSION = 1;
export const THREADS_STORE_NAME = 'threads';

interface AgentThreadDbSchema extends DBSchema {
  threads: {
    key: string;
    value: AgentThread;
    indexes: {
      'by-repoId': string;
      'by-updatedAt': number;
    };
  };
}

let threadDbPromise: Promise<IDBPDatabase<AgentThreadDbSchema>> | null = null;

function openThreadDb(): Promise<IDBPDatabase<AgentThreadDbSchema>> {
  if (!threadDbPromise) {
    threadDbPromise = openDB<AgentThreadDbSchema>(THREAD_DB_NAME, THREAD_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(THREADS_STORE_NAME)) {
          const store = db.createObjectStore(THREADS_STORE_NAME, { keyPath: 'id' });
          store.createIndex('by-repoId', 'repoId');
          store.createIndex('by-updatedAt', 'updatedAt');
        }
      },
      terminated() {
        threadDbPromise = null;
      },
    }).catch((err: unknown) => {
      threadDbPromise = null;
      throw err;
    });
  }
  return threadDbPromise;
}

/**
 * Persists (inserts or updates) an agent conversation thread in local IndexedDB.
 */
export async function saveAgentThread(thread: AgentThread): Promise<AgentThread> {
  const db = await openThreadDb();
  await db.put(THREADS_STORE_NAME, thread);
  return thread;
}

/**
 * Loads a single agent thread by ID.
 */
export async function loadAgentThread(threadId: string): Promise<AgentThread | undefined> {
  const db = await openThreadDb();
  return db.get(THREADS_STORE_NAME, threadId);
}

/**
 * Lists all agent threads belonging to one repository, sorted by `updatedAt` descending.
 */
export async function listRepoThreads(repoId: string): Promise<AgentThread[]> {
  const db = await openThreadDb();
  const threads = await db.getAllFromIndex(THREADS_STORE_NAME, 'by-repoId', repoId);
  threads.sort((a, b) => b.updatedAt - a.updatedAt);
  return threads;
}

/**
 * Deletes a single agent thread by ID.
 */
export async function deleteAgentThread(threadId: string): Promise<void> {
  const db = await openThreadDb();
  await db.delete(THREADS_STORE_NAME, threadId);
}

/**
 * Deletes every agent thread belonging to a specific repository.
 */
export async function deleteRepoThreads(repoId: string): Promise<void> {
  const db = await openThreadDb();
  const tx = db.transaction(THREADS_STORE_NAME, 'readwrite');
  const index = tx.store.index('by-repoId');
  const keys = await index.getAllKeys(repoId);
  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done]);
}

/**
 * 1-click Purge Repo Cache (`US-3.43`): removes every persisted thread across all repos.
 */
export async function purgeAllAgentThreads(): Promise<void> {
  const db = await openThreadDb();
  const tx = db.transaction(THREADS_STORE_NAME, 'readwrite');
  await Promise.all([tx.store.clear(), tx.done]);
}

/**
 * Closes and clears the cached IndexedDB thread connection handle.
 */
export async function closeAgentThreadDb(): Promise<void> {
  if (!threadDbPromise) {
    return;
  }
  const db = await threadDbPromise;
  db.close();
  threadDbPromise = null;
}
