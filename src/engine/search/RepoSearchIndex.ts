import {
  create,
  insert,
  load,
  remove,
  save,
  search,
  type Orama,
  type RawData,
  type Results,
  type TypedDocument,
  type WhereCondition,
} from '@orama/orama';
import type { CodeSymbol, IndexedFile, SymbolMatch } from '@/types';
import { generateSearchTokens, generateTrigrams, splitIdentifierWords } from './tokenizer';

const REPO_SEARCH_SCHEMA = {
  docType: 'enum',
  symbolId: 'string',
  filePath: 'string',
  path: 'string',
  name: 'string',
  kind: 'enum',
  signature: 'string',
  docstring: 'string',
  language: 'enum',
  exported: 'boolean',
  startLine: 'number',
  endLine: 'number',
  skeletonText: 'string',
  exportNames: 'string',
  trigrams: 'string',
} as const;

type RepoSearchDb = Orama<typeof REPO_SEARCH_SCHEMA>;
type RepoSearchDoc = TypedDocument<RepoSearchDb>;
type RepoSearchWhere = WhereCondition<typeof REPO_SEARCH_SCHEMA>;

export interface SearchSymbolsQuery {
  query: string;
  kind?: string;
  language?: string;
  limit?: number;
}

export interface SearchFilesQuery {
  query: string;
  language?: string;
  limit?: number;
}

export interface FileSearchMatch {
  path: string;
  language: string;
  skeletonText: string;
  exportNames: string[];
  score: number;
}

export interface RepoSearchSnapshot {
  version: 1;
  rawData: RawData;
  fileDocIds: Record<string, string[]>;
}

const DEFAULT_SYMBOL_LIMIT = 20;
const DEFAULT_FILE_LIMIT = 20;

function assertSync<T>(value: T | Promise<T>): T {
  if (value instanceof Promise) {
    throw new Error('Unexpected async Orama operation in RepoSearchIndex');
  }
  return value;
}

function createEmptyDb(): RepoSearchDb {
  return create({ schema: REPO_SEARCH_SCHEMA });
}

function isWithinEditDistanceOne(a: string, b: string): boolean {
  const lenDiff = Math.abs(a.length - b.length);
  if (lenDiff > 1) return false;
  if (a === b) return true;

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) {
      i += 1;
    } else if (b.length > a.length) {
      j += 1;
    } else {
      i += 1;
      j += 1;
    }
  }

  if (i < a.length || j < b.length) {
    edits += 1;
  }
  return edits <= 1;
}

/**
 * Guards against Orama v3.1.18's `threshold: 0` bug (`matches === keywordsCount`
 * counts multiple prefix/fuzzy hits per token and stale removed radix keys, causing
 * both false positives and false negatives). Always run Orama with `threshold: 1`
 * and enforce exact all-token / trigram matching deterministically here.
 */
function docMatchesAllTokens(
  docTokens: string[],
  queryTokens: string[],
  allowFuzzy: boolean,
): boolean {
  if (queryTokens.length === 0) return true;
  const tokenSet = new Set(docTokens);

  return queryTokens.every((qt) => {
    if (tokenSet.has(qt)) return true;
    for (const dt of docTokens) {
      if (dt.startsWith(qt)) return true;
      if (allowFuzzy && qt.length >= 4 && isWithinEditDistanceOne(qt, dt)) return true;
    }
    return false;
  });
}

function getSymbolDocTokens(doc: RepoSearchDoc): string[] {
  return splitIdentifierWords(
    `${doc.name} ${doc.signature} ${doc.docstring} ${doc.filePath}`,
  );
}

function getFileDocTokens(doc: RepoSearchDoc): string[] {
  return splitIdentifierWords(`${doc.path} ${doc.exportNames} ${doc.skeletonText}`);
}

function getDocTrigramSet(doc: RepoSearchDoc): Set<string> {
  return new Set(doc.trigrams ? doc.trigrams.split(/\s+/).filter(Boolean) : []);
}

function scoreNameAffinity(queryLower: string, name: string): number {
  if (!queryLower) return 0;
  const nameLower = name.toLowerCase();
  if (nameLower === queryLower) return 100;
  if (nameLower.startsWith(queryLower)) return 50;
  if (nameLower.includes(queryLower)) return 25;
  return 0;
}

/**
 * Orama-powered repository search index storing both AST symbol documents
 * and file skeleton documents with camelCase/snake_case + trigram tokens,
 * incremental per-file upsert/remove, and IndexedDB snapshot serialization.
 */
export class RepoSearchIndex {
  private db: RepoSearchDb;
  private fileDocIds: Map<string, string[]>;

  constructor(db?: RepoSearchDb, fileDocIds?: Map<string, string[]>) {
    this.db = db ?? createEmptyDb();
    this.fileDocIds = fileDocIds ?? new Map();
  }

  /**
   * Replaces all indexed documents (file + symbols) for `file.path`.
   */
  upsertFile(file: IndexedFile, symbols: CodeSymbol[]): void {
    this.removeFile(file.path);

    const docIds: string[] = [];
    const exportNamesText = file.exportNames.join(' ');
    const fileTokenSource = `${file.path} ${exportNamesText} ${file.skeletonText}`;

    const fileDocId = assertSync(
      insert(this.db, {
        docType: 'file',
        symbolId: '',
        filePath: file.path,
        path: file.path,
        name: file.path.split('/').pop() ?? file.path,
        kind: '',
        signature: '',
        docstring: '',
        language: file.language,
        exported: file.exportNames.length > 0,
        startLine: 1,
        endLine: file.lineCount,
        skeletonText: file.skeletonText,
        exportNames: exportNamesText,
        trigrams: generateSearchTokens(fileTokenSource),
      }),
    );
    docIds.push(fileDocId);

    for (const sym of symbols) {
      const symTokenSource = `${sym.name} ${sym.signature} ${sym.docstring ?? ''} ${sym.filePath}`;
      const symDocId = assertSync(
        insert(this.db, {
          docType: 'symbol',
          symbolId: sym.id,
          filePath: sym.filePath,
          path: sym.filePath,
          name: sym.name,
          kind: sym.kind,
          signature: sym.signature,
          docstring: sym.docstring ?? '',
          language: file.language,
          exported: sym.exported,
          startLine: sym.startLine,
          endLine: sym.endLine,
          skeletonText: '',
          exportNames: '',
          trigrams: generateSearchTokens(symTokenSource),
        }),
      );
      docIds.push(symDocId);
    }

    this.fileDocIds.set(file.path, docIds);
  }

  /**
   * Deletes all indexed file and symbol documents associated with `filePath`.
   */
  removeFile(filePath: string): void {
    const existingIds = this.fileDocIds.get(filePath);
    if (!existingIds) return;

    for (const id of existingIds) {
      assertSync(remove(this.db, id));
    }
    this.fileDocIds.delete(filePath);
  }

  /**
   * Bulk-indexes a full repository file and symbol map.
   */
  indexRepository(
    files: Record<string, IndexedFile>,
    symbols: Record<string, CodeSymbol>,
  ): void {
    const symbolsByFile = new Map<string, CodeSymbol[]>();
    for (const sym of Object.values(symbols)) {
      let list = symbolsByFile.get(sym.filePath);
      if (!list) {
        list = [];
        symbolsByFile.set(sym.filePath, list);
      }
      list.push(sym);
    }

    for (const file of Object.values(files)) {
      this.upsertFile(file, symbolsByFile.get(file.path) ?? []);
    }
  }

  /**
   * Searches indexed symbols by word tokens, fuzzy match, and trigrams.
   */
  searchSymbols(params: SearchSymbolsQuery): SymbolMatch[] {
    const limit = params.limit ?? DEFAULT_SYMBOL_LIMIT;
    if (limit <= 0) return [];

    const trimmed = params.query.trim();
    const queryLower = trimmed.toLowerCase();
    const filters: RepoSearchWhere[] = [{ docType: { eq: 'symbol' } }];
    if (params.kind) filters.push({ kind: { eq: params.kind } });
    if (params.language) filters.push({ language: { eq: params.language } });
    const where: RepoSearchWhere = filters.length === 1 ? filters[0]! : { and: filters };

    const merged = new Map<string, { score: number; doc: RepoSearchDoc }>();
    const addResults = (
      res: Results<RepoSearchDoc>,
      weight: number,
      predicate?: (doc: RepoSearchDoc) => boolean,
    ) => {
      for (const hit of res.hits) {
        const key = hit.document.symbolId;
        if (!key) continue;
        if (predicate && !predicate(hit.document)) continue;
        const boosted =
          hit.score * weight + scoreNameAffinity(queryLower, hit.document.name);
        const existing = merged.get(key);
        if (!existing || boosted > existing.score) {
          merged.set(key, { score: boosted, doc: hit.document });
        }
      }
    };

    const internalLimit = Math.max(limit * 10, 100);

    if (!trimmed) {
      const res = assertSync(
        search(this.db, {
          term: '',
          where,
          limit: internalLimit,
        }),
      );
      addResults(res, 1);
    } else {
      const words = splitIdentifierWords(trimmed);
      const wordTerm = words.length > 0 ? words.join(' ') : trimmed;
      const isMultiWordPhrase = /\s+/.test(trimmed);

      const primaryRes = assertSync(
        search(this.db, {
          term: wordTerm,
          properties: ['name', 'signature', 'docstring', 'trigrams'],
          boost: { name: 6, signature: 2, docstring: 1.5, trigrams: 2 },
          tolerance: 1,
          threshold: 1,
          where,
          limit: internalLimit,
        }),
      );
      addResults(primaryRes, 1.5, (doc) =>
        docMatchesAllTokens(getSymbolDocTokens(doc), words, true),
      );

      const trigrams = generateTrigrams(trimmed, 30);
      if (trigrams.length > 0 && merged.size < limit) {
        const triRes = assertSync(
          search(this.db, {
            term: trigrams.join(' '),
            properties: ['trigrams'],
            tolerance: 0,
            threshold: 1,
            where,
            limit: internalLimit,
          }),
        );
        addResults(triRes, 0.6, (doc) => {
          const triSet = getDocTrigramSet(doc);
          return trigrams.every((tri) => triSet.has(tri));
        });
      }

      if (isMultiWordPhrase && merged.size === 0) {
        addResults(primaryRes, 0.5);
      }
    }

    return Array.from(merged.values())
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const nameCmp = a.doc.name.localeCompare(b.doc.name);
        return nameCmp !== 0 ? nameCmp : a.doc.filePath.localeCompare(b.doc.filePath);
      })
      .slice(0, limit)
      .map(({ doc }) => ({
        symbolId: doc.symbolId,
        filePath: doc.filePath,
        name: doc.name,
        kind: doc.kind as CodeSymbol['kind'],
        signature: doc.signature,
        startLine: doc.startLine,
        endLine: doc.endLine,
      }));
  }

  /**
   * Searches indexed file skeletons and export metadata.
   */
  searchFiles(params: SearchFilesQuery): FileSearchMatch[] {
    const limit = params.limit ?? DEFAULT_FILE_LIMIT;
    if (limit <= 0) return [];

    const trimmed = params.query.trim();
    const queryLower = trimmed.toLowerCase();
    const filters: RepoSearchWhere[] = [{ docType: { eq: 'file' } }];
    if (params.language) filters.push({ language: { eq: params.language } });
    const where: RepoSearchWhere = filters.length === 1 ? filters[0]! : { and: filters };

    const merged = new Map<string, { score: number; doc: RepoSearchDoc }>();
    const addResults = (
      res: Results<RepoSearchDoc>,
      weight: number,
      predicate?: (doc: RepoSearchDoc) => boolean,
    ) => {
      for (const hit of res.hits) {
        const key = hit.document.path;
        if (!key) continue;
        if (predicate && !predicate(hit.document)) continue;
        const boosted =
          hit.score * weight + scoreNameAffinity(queryLower, hit.document.path);
        const existing = merged.get(key);
        if (!existing || boosted > existing.score) {
          merged.set(key, { score: boosted, doc: hit.document });
        }
      }
    };

    const internalLimit = Math.max(limit * 10, 100);

    if (!trimmed) {
      const res = assertSync(
        search(this.db, {
          term: '',
          where,
          limit: internalLimit,
        }),
      );
      addResults(res, 1);
    } else {
      const words = splitIdentifierWords(trimmed);
      const wordTerm = words.length > 0 ? words.join(' ') : trimmed;
      const isMultiWordPhrase = /\s+/.test(trimmed);

      const primaryRes = assertSync(
        search(this.db, {
          term: wordTerm,
          properties: ['path', 'exportNames', 'skeletonText', 'trigrams'],
          boost: { path: 5, exportNames: 4, skeletonText: 2, trigrams: 1.5 },
          tolerance: 1,
          threshold: 1,
          where,
          limit: internalLimit,
        }),
      );
      addResults(primaryRes, 1.5, (doc) =>
        docMatchesAllTokens(getFileDocTokens(doc), words, true),
      );

      const trigrams = generateTrigrams(trimmed, 30);
      if (trigrams.length > 0 && merged.size < limit) {
        const triRes = assertSync(
          search(this.db, {
            term: trigrams.join(' '),
            properties: ['trigrams'],
            tolerance: 0,
            threshold: 1,
            where,
            limit: internalLimit,
          }),
        );
        addResults(triRes, 0.6, (doc) => {
          const triSet = getDocTrigramSet(doc);
          return trigrams.every((tri) => triSet.has(tri));
        });
      }

      if (isMultiWordPhrase && merged.size === 0) {
        addResults(primaryRes, 0.5);
      }
    }

    return Array.from(merged.values())
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.doc.path.localeCompare(b.doc.path);
      })
      .slice(0, limit)
      .map(({ score, doc }) => ({
        path: doc.path,
        language: String(doc.language),
        skeletonText: doc.skeletonText,
        exportNames: doc.exportNames ? doc.exportNames.split(' ').filter(Boolean) : [],
        score,
      }));
  }

  /**
   * Serializes the Orama index and file-to-doc-ID tracking map for IndexedDB.
   */
  exportSnapshot(): RepoSearchSnapshot {
    const fileDocIds: Record<string, string[]> = {};
    for (const [filePath, ids] of this.fileDocIds) {
      fileDocIds[filePath] = [...ids];
    }
    return {
      version: 1,
      rawData: save(this.db),
      fileDocIds,
    };
  }

  /**
   * Restores a live RepoSearchIndex from a previously exported snapshot.
   */
  static fromSnapshot(snapshot: RepoSearchSnapshot): RepoSearchIndex {
    if (snapshot.version !== 1) {
      throw new Error(`Unsupported RepoSearchSnapshot version: ${String(snapshot.version)}`);
    }
    const db = createEmptyDb();
    load(db, snapshot.rawData);
    const fileDocIds = new Map<string, string[]>();
    for (const [filePath, ids] of Object.entries(snapshot.fileDocIds)) {
      fileDocIds.set(filePath, [...ids]);
    }
    return new RepoSearchIndex(db, fileDocIds);
  }

  getStats(): { fileCount: number; docCount: number } {
    let docCount = 0;
    for (const ids of this.fileDocIds.values()) {
      docCount += ids.length;
    }
    return { fileCount: this.fileDocIds.size, docCount };
  }
}
