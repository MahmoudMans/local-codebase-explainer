import type { CodeSymbol, DependencyEdge, RawRepoFile } from '@/types';
import { buildSymbolId, normalizePosixPath } from '../language';
import type { ExtractedImport, FileExtractionResult } from '../types';

function stripSqlCommentsPreservingLines(sql: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;

  while (i < sql.length) {
    const ch = sql[i] ?? '';
    const next = sql[i + 1] ?? '';

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        out += sql[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function unquoteIdentifier(raw: string): string {
  return raw.replace(/^[`"[]|[`"\]]$/g, '').trim();
}

function splitSchemaAndName(raw: string): { full: string; simple: string } {
  const parts = raw
    .split('.')
    .map((p) => unquoteIdentifier(p))
    .filter(Boolean);
  const simple = parts[parts.length - 1] ?? raw;
  const full = parts.join('.');
  return { full, simple };
}

function lineNumberAtOffset(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function findStatementEndLine(cleaned: string, startOffset: number): number {
  const semiIdx = cleaned.indexOf(';', startOffset);
  if (semiIdx === -1) {
    return lineNumberAtOffset(cleaned, cleaned.length);
  }
  return lineNumberAtOffset(cleaned, semiIdx);
}

function isSqlEntryFile(filePath: string): boolean {
  const normalized = normalizePosixPath(filePath).toLowerCase();
  if (normalized.includes('/migrations/') || normalized.startsWith('migrations/')) {
    return true;
  }
  const baseName = normalized.split('/').pop() ?? normalized;
  return baseName === 'schema.sql' || baseName === 'seed.sql' || baseName === 'init.sql';
}

const IDENT_PART = '(?:`[^`]+`|"[^"]+"|\\[[^\\]]+\\]|[A-Za-z_][A-Za-z0-9_$]*)';
const QUAL_IDENT = `${IDENT_PART}(?:\\s*\\.\\s*${IDENT_PART})?`;

const CREATE_TABLE_RE = new RegExp(
  `\\bCREATE\\s+(?:(?:TEMP|TEMPORARY|UNLOGGED|GLOBAL|LOCAL)\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUAL_IDENT})`,
  'gi',
);
const CREATE_VIEW_RE = new RegExp(
  `\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:(?:TEMP|TEMPORARY|MATERIALIZED)\\s+)?VIEW\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUAL_IDENT})`,
  'gi',
);
const CREATE_FUNCTION_RE = new RegExp(
  `\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(${QUAL_IDENT})\\s*\\(`,
  'gi',
);
const CREATE_INDEX_RE = new RegExp(
  `\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(${QUAL_IDENT})\\s+ON\\s+(${QUAL_IDENT})`,
  'gi',
);
const REFERENCES_RE = new RegExp(`\\bREFERENCES\\s+(${QUAL_IDENT})`, 'gi');

export function extractSqlDdl(filePath: string, content: string): FileExtractionResult {
  const cleaned = stripSqlCommentsPreservingLines(content);
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];

  for (const match of cleaned.matchAll(CREATE_TABLE_RE)) {
    const rawName = match[1];
    if (!rawName || match.index === undefined) continue;
    const { simple } = splitSchemaAndName(rawName);
    const startLine = lineNumberAtOffset(cleaned, match.index);
    const endLine = findStatementEndLine(cleaned, match.index);
    symbols.push({
      id: buildSymbolId(filePath, simple, startLine),
      filePath,
      name: simple,
      kind: 'table',
      signature: `CREATE TABLE ${simple}`,
      exported: true,
      startLine,
      endLine,
      cyclomaticComplexity: 0,
    });
    exportNames.add(simple);
  }

  for (const match of cleaned.matchAll(CREATE_VIEW_RE)) {
    const rawName = match[1];
    if (!rawName || match.index === undefined) continue;
    const { simple } = splitSchemaAndName(rawName);
    const startLine = lineNumberAtOffset(cleaned, match.index);
    const endLine = findStatementEndLine(cleaned, match.index);
    symbols.push({
      id: buildSymbolId(filePath, simple, startLine),
      filePath,
      name: simple,
      kind: 'table',
      signature: `CREATE VIEW ${simple}`,
      exported: true,
      startLine,
      endLine,
      cyclomaticComplexity: 0,
    });
    exportNames.add(simple);
  }

  for (const match of cleaned.matchAll(CREATE_FUNCTION_RE)) {
    const rawName = match[1];
    if (!rawName || match.index === undefined) continue;
    const { simple } = splitSchemaAndName(rawName);
    const startLine = lineNumberAtOffset(cleaned, match.index);
    const endLine = findStatementEndLine(cleaned, match.index);
    symbols.push({
      id: buildSymbolId(filePath, simple, startLine),
      filePath,
      name: simple,
      kind: 'function',
      signature: `CREATE FUNCTION ${simple}()`,
      exported: true,
      startLine,
      endLine,
      cyclomaticComplexity: 1,
    });
    exportNames.add(simple);
  }

  for (const match of cleaned.matchAll(CREATE_INDEX_RE)) {
    const rawIdx = match[1];
    const rawTbl = match[2];
    if (!rawIdx || !rawTbl || match.index === undefined) continue;
    const { simple: idxName } = splitSchemaAndName(rawIdx);
    const { simple: tblName } = splitSchemaAndName(rawTbl);
    const startLine = lineNumberAtOffset(cleaned, match.index);
    const endLine = findStatementEndLine(cleaned, match.index);
    symbols.push({
      id: buildSymbolId(filePath, idxName, startLine),
      filePath,
      name: idxName,
      kind: 'type',
      signature: `CREATE INDEX ${idxName} ON ${tblName}`,
      exported: false,
      startLine,
      endLine,
      cyclomaticComplexity: 0,
    });
  }

  symbols.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));

  for (const match of cleaned.matchAll(REFERENCES_RE)) {
    const rawTarget = match[1];
    if (!rawTarget || match.index === undefined) continue;
    const { full, simple } = splitSchemaAndName(rawTarget);
    imports.push({
      specifier: full.toLowerCase(),
      importedSymbols: [simple],
      isTypeOnly: false,
      isDynamic: false,
      line: lineNumberAtOffset(cleaned, match.index),
    });
  }

  const importsRaw = [...new Set(imports.map((imp) => imp.specifier))];
  const skeletonText = symbols.map((sym) => sym.signature).join('\n');

  return {
    language: 'sql',
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: isSqlEntryFile(filePath),
    skeletonText,
    maxFunctionComplexity: symbols.reduce((m, s) => Math.max(m, s.cyclomaticComplexity), 0),
    frameworksDetected: [],
    declaredDependencies: [],
  };
}

/**
 * Indexes all SQL tables and views declared across repository `.sql` files (lowercase keys).
 */
export function buildSqlTableIndex(files: readonly RawRepoFile[]): Map<string, string> {
  const tableToFile = new Map<string, string>();
  for (const file of files) {
    const normalized = normalizePosixPath(file.path);
    if (!normalized.toLowerCase().endsWith('.sql')) continue;
    const cleaned = stripSqlCommentsPreservingLines(file.content);
    for (const pattern of [CREATE_TABLE_RE, CREATE_VIEW_RE]) {
      for (const match of cleaned.matchAll(pattern)) {
        const rawName = match[1];
        if (!rawName) continue;
        const { full, simple } = splitSchemaAndName(rawName);
        if (!tableToFile.has(full.toLowerCase())) {
          tableToFile.set(full.toLowerCase(), normalized);
        }
        if (!tableToFile.has(simple.toLowerCase())) {
          tableToFile.set(simple.toLowerCase(), normalized);
        }
      }
    }
  }
  return tableToFile;
}

/**
 * Resolves `REFERENCES <targetTable>` foreign key imports to the `.sql` file defining that table.
 * Self-references within the same file are skipped.
 */
export function resolveSqlForeignKeyEdges(
  importerPath: string,
  imports: readonly ExtractedImport[],
  tableToFile: ReadonlyMap<string, string>,
): DependencyEdge[] {
  const edgeMap = new Map<string, Set<string>>();

  for (const imp of imports) {
    const fullKey = imp.specifier.toLowerCase();
    const simpleKey = fullKey.split('.').pop() ?? fullKey;
    const targetFile = tableToFile.get(fullKey) ?? tableToFile.get(simpleKey);
    if (!targetFile || targetFile === importerPath) continue;

    const syms = edgeMap.get(targetFile) ?? new Set<string>();
    const symbolLabel = imp.importedSymbols[0] ?? simpleKey;
    if (symbolLabel) syms.add(symbolLabel);
    edgeMap.set(targetFile, syms);
  }

  return [...edgeMap.entries()]
    .map(([toPath, syms]) => ({
      fromPath: importerPath,
      toPath,
      importedSymbols: [...syms].sort(),
      isTypeOnly: false,
      isCircularMember: false,
    }))
    .sort((a, b) => a.fromPath.localeCompare(b.fromPath) || a.toPath.localeCompare(b.toPath));
}
