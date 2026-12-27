import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { mergeAuditRuleConfig, type AuditRuleConfig } from './ruleConfig';

export const AUDIT_RULES_DB_NAME = 'local-codebase-explainer-audit-rules';
export const AUDIT_RULES_DB_VERSION = 1;
export const AUDIT_RULES_STORE_NAME = 'ruleConfigs';

export interface SavedAuditRuleRecord {
  repoId: string;
  config: AuditRuleConfig;
  updatedAt: number;
}

interface AuditRuleDbSchema extends DBSchema {
  ruleConfigs: {
    key: string;
    value: SavedAuditRuleRecord;
    indexes: {
      'by-updatedAt': number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<AuditRuleDbSchema>> | null = null;

function openAuditRuleDb(): Promise<IDBPDatabase<AuditRuleDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<AuditRuleDbSchema>(AUDIT_RULES_DB_NAME, AUDIT_RULES_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(AUDIT_RULES_STORE_NAME)) {
          const store = db.createObjectStore(AUDIT_RULES_STORE_NAME, { keyPath: 'repoId' });
          store.createIndex('by-updatedAt', 'updatedAt');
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

/**
 * Persists custom audit rule configuration per `repoId` in IndexedDB (`US-3.31`).
 */
export async function saveAuditRuleConfig(
  repoId: string,
  config: AuditRuleConfig,
): Promise<SavedAuditRuleRecord> {
  const normalized = mergeAuditRuleConfig(config);
  const record: SavedAuditRuleRecord = {
    repoId,
    config: normalized,
    updatedAt: Date.now(),
  };
  const db = await openAuditRuleDb();
  await db.put(AUDIT_RULES_STORE_NAME, record);
  return record;
}

/**
 * Loads persisted audit rule configuration for `repoId`, normalized with defaults.
 */
export async function loadAuditRuleConfig(repoId: string): Promise<AuditRuleConfig | undefined> {
  const db = await openAuditRuleDb();
  const record = await db.get(AUDIT_RULES_STORE_NAME, repoId);
  return record ? mergeAuditRuleConfig(record.config) : undefined;
}

/**
 * Deletes saved audit rule configuration for a single repository.
 */
export async function deleteAuditRuleConfig(repoId: string): Promise<void> {
  const db = await openAuditRuleDb();
  await db.delete(AUDIT_RULES_STORE_NAME, repoId);
}

/**
 * Clears all saved audit rule configurations across repositories.
 */
export async function purgeAllAuditRuleConfigs(): Promise<void> {
  const db = await openAuditRuleDb();
  await db.clear(AUDIT_RULES_STORE_NAME);
}

/**
 * Closes and resets the cached IndexedDB connection handle.
 */
export async function closeAuditRuleDb(): Promise<void> {
  if (!dbPromise) {
    return;
  }
  const db = await dbPromise;
  db.close();
  dbPromise = null;
}
