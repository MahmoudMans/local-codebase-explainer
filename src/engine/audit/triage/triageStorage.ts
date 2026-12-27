import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PreScanFinding, RepoIndex } from '@/types';
import type { LocalTriageEntry, SaveLocalTriageInput } from './types';

export const TRIAGE_DB_NAME = 'local-codebase-explainer-triage';
export const TRIAGE_DB_VERSION = 1;
export const TRIAGE_STORE_NAME = 'triage';

interface TriageDbSchema extends DBSchema {
  triage: {
    key: [string, string];
    value: LocalTriageEntry;
    indexes: {
      'by-repoId': string;
      'by-filePath': string;
    };
  };
}

let triageDbPromise: Promise<IDBPDatabase<TriageDbSchema>> | null = null;

function openTriageDb(): Promise<IDBPDatabase<TriageDbSchema>> {
  if (!triageDbPromise) {
    triageDbPromise = openDB<TriageDbSchema>(TRIAGE_DB_NAME, TRIAGE_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(TRIAGE_STORE_NAME)) {
          const store = db.createObjectStore(TRIAGE_STORE_NAME, {
            keyPath: ['repoId', 'key'],
          });
          store.createIndex('by-repoId', 'repoId');
          store.createIndex('by-filePath', 'filePath');
        }
      },
      terminated() {
        triageDbPromise = null;
      },
    }).catch((err: unknown) => {
      triageDbPromise = null;
      throw err;
    });
  }
  return triageDbPromise;
}

/**
 * Deterministic 32-bit FNV-1a hash of whitespace-normalized text for stable
 * fallback finding fingerprints when no AST symbol is associated.
 */
function hashSnippet(snippet: string): string {
  const normalized = snippet.trim().replace(/\s+/g, ' ');
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function resolveSymbolName(finding: PreScanFinding, index: RepoIndex): string | undefined {
  if (finding.symbolId) {
    const indexed = index.symbols[finding.symbolId];
    if (indexed?.name) {
      return indexed.name;
    }
    const parts = finding.symbolId.split('::');
    if (parts.length >= 3 && parts[1]) {
      return parts[1];
    }
  }

  for (const sym of Object.values(index.symbols)) {
    if (sym.filePath !== finding.filePath) continue;
    if (sym.startLine <= finding.startLine && finding.endLine <= sym.endLine) {
      return sym.name;
    }
  }

  return undefined;
}

/**
 * Builds a stable triage fingerprint key `(ruleId, filePath, symbolName ?? snippetHash)`
 * so local review decisions survive incremental folder re-syncs even if line numbers shift.
 */
export function buildFindingTriageKey(finding: PreScanFinding, index: RepoIndex): string {
  const symbolName = resolveSymbolName(finding, index);
  const anchor = symbolName ? `sym:${symbolName}` : `snip:${hashSnippet(finding.snippet)}`;
  return `${finding.ruleId}::${finding.filePath}::${anchor}`;
}

/**
 * Persists a local triage decision (confirmed, false_positive, deferred, reviewed) in IndexedDB.
 */
export async function saveFindingTriage(input: SaveLocalTriageInput): Promise<LocalTriageEntry> {
  const entry: LocalTriageEntry = {
    key: input.key,
    repoId: input.repoId,
    ruleId: input.ruleId,
    filePath: input.filePath,
    decision: input.decision,
    ...(input.note !== undefined && input.note.trim().length > 0 ? { note: input.note.trim() } : {}),
    updatedAt: input.updatedAt ?? Date.now(),
  };

  const db = await openTriageDb();
  await db.put(TRIAGE_STORE_NAME, entry);
  return entry;
}

/**
 * Loads all saved triage entries for one repository sorted by `updatedAt` descending.
 */
export async function loadRepoTriageEntries(repoId: string): Promise<LocalTriageEntry[]> {
  const db = await openTriageDb();
  const entries = await db.getAllFromIndex(TRIAGE_STORE_NAME, 'by-repoId', repoId);
  entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return entries;
}

/**
 * Deletes a single persisted triage decision by `(repoId, key)`.
 */
export async function deleteFindingTriage(repoId: string, key: string): Promise<void> {
  const db = await openTriageDb();
  await db.delete(TRIAGE_STORE_NAME, [repoId, key]);
}

/**
 * Applies saved local triage entries onto fresh or re-synced findings using
 * stable `buildFindingTriageKey` matching.
 */
export function applyTriageToFindings(
  findings: readonly PreScanFinding[],
  index: RepoIndex,
  entries: readonly LocalTriageEntry[],
): PreScanFinding[] {
  if (entries.length === 0) {
    return findings.map((f) => ({ ...f }));
  }

  const byKey = new Map<string, LocalTriageEntry>();
  for (const entry of entries) {
    const existing = byKey.get(entry.key);
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      byKey.set(entry.key, entry);
    }
  }

  return findings.map((finding) => {
    const key = buildFindingTriageKey(finding, index);
    const entry = byKey.get(key);
    if (!entry) {
      return { ...finding };
    }

    switch (entry.decision) {
      case 'confirmed':
        return {
          ...finding,
          triageStatus: 'confirmed',
          userState: 'reviewed',
        };
      case 'false_positive':
        return {
          ...finding,
          triageStatus: 'false_positive',
          userState: 'dismissed',
        };
      case 'reviewed':
        return {
          ...finding,
          userState: 'reviewed',
        };
      case 'deferred':
        return {
          ...finding,
          userState: 'open',
        };
    }
  });
}

/**
 * Removes every triage entry across all repositories (1-click Purge Cache).
 */
export async function purgeAllTriageEntries(): Promise<void> {
  const db = await openTriageDb();
  const tx = db.transaction(TRIAGE_STORE_NAME, 'readwrite');
  await Promise.all([tx.store.clear(), tx.done]);
}

/**
 * Closes and clears the cached IndexedDB triage database connection.
 */
export async function closeTriageDb(): Promise<void> {
  if (!triageDbPromise) {
    return;
  }
  const db = await triageDbPromise;
  db.close();
  triageDbPromise = null;
}
