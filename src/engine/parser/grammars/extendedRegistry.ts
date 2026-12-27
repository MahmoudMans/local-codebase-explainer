import type { Tree } from 'web-tree-sitter';
import type { SupportedWasmLanguage } from '@/engine/wasm/loader';
import type { DependencyEdge, RawRepoFile } from '@/types';
import { getExtensionLower, normalizePosixPath } from '../language';
import type { ExtractedImport, FileExtractionResult } from '../types';
import { extractCppAst, resolveCppInclude } from './cppExtractor';
import { extractGoAst, parseGoModModulePrefix, resolveGoImport } from './goExtractor';
import { extractJavaAst, resolveJavaImport } from './javaExtractor';
import { extractRustAst, parseCargoTomlInfo, resolveRustImport } from './rustExtractor';
import { dirnamePosix } from './shared';
import { buildSqlTableIndex, extractSqlDdl, resolveSqlForeignKeyEdges } from './sqlExtractor';

const EXTENDED_EXTENSION_MAP: Record<string, string> = {
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.inl': 'cpp',
  '.sql': 'sql',
};

const EXTENDED_LANGUAGE_TO_WASM: Record<string, SupportedWasmLanguage> = {
  go: 'go',
  rust: 'rust',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
};

export function detectExtendedLanguageFromPath(filePath: string): string | null {
  const ext = getExtensionLower(filePath);
  return EXTENDED_EXTENSION_MAP[ext] ?? null;
}

export function mapExtendedLanguageToWasm(language: string): SupportedWasmLanguage | null {
  return EXTENDED_LANGUAGE_TO_WASM[language] ?? null;
}

export function extractExtendedLanguageFile(
  filePath: string,
  source: string,
  language: string,
  tree?: Tree,
): FileExtractionResult {
  if (language === 'sql') {
    return extractSqlDdl(filePath, source);
  }
  if (!tree) {
    throw new Error(`A parsed web-tree-sitter Tree is required to extract language "${language}"`);
  }
  if (language === 'go') {
    return extractGoAst(filePath, source, tree);
  }
  if (language === 'rust') {
    return extractRustAst(filePath, source, tree);
  }
  if (language === 'java') {
    return extractJavaAst(filePath, source, tree);
  }
  if (language === 'c' || language === 'cpp') {
    return extractCppAst(filePath, source, tree, language);
  }
  throw new Error(`Unsupported extended language: "${language}"`);
}

export interface ExtendedResolverContext {
  filePathSet: Set<string>;
  goModules: Array<{ dir: string; modulePrefix: string }>;
  cargoDeps: Set<string>;
  cargoCrateDirs: string[];
  sqlTableIndex: Map<string, string>;
  manifestFrameworks: Set<string>;
}

export function buildExtendedResolverContext(files: readonly RawRepoFile[]): ExtendedResolverContext {
  const filePathSet = new Set<string>();
  const goModules: Array<{ dir: string; modulePrefix: string }> = [];
  const cargoDeps = new Set<string>();
  const cargoCrateDirs: string[] = [];
  const manifestFrameworks = new Set<string>();

  for (const file of files) {
    const normalized = normalizePosixPath(file.path);
    filePathSet.add(normalized);
    const baseName = (normalized.split('/').pop() ?? normalized).toLowerCase();

    if (baseName === 'go.mod') {
      const modulePrefix = parseGoModModulePrefix(file.content);
      if (modulePrefix) {
        goModules.push({ dir: dirnamePosix(normalized), modulePrefix });
      }
    } else if (baseName === 'cargo.toml') {
      const info = parseCargoTomlInfo(file.content);
      cargoCrateDirs.push(dirnamePosix(normalized));
      for (const dep of info.dependencies) cargoDeps.add(dep);
      for (const fw of info.frameworksDetected) manifestFrameworks.add(fw);
    }
  }

  goModules.sort((a, b) => b.dir.length - a.dir.length);
  cargoCrateDirs.sort((a, b) => b.length - a.length);

  return {
    filePathSet,
    goModules,
    cargoDeps,
    cargoCrateDirs,
    sqlTableIndex: buildSqlTableIndex(files),
    manifestFrameworks,
  };
}

function findNearestCrateRoot(importerPath: string, crateDirs: readonly string[]): string {
  for (const dir of crateDirs) {
    if (!dir) return '';
    if (importerPath.startsWith(`${dir}/`)) return dir;
  }
  return '';
}

export function resolveExtendedLanguageImports(
  importerPath: string,
  language: string,
  imports: readonly ExtractedImport[],
  ctx: ExtendedResolverContext,
): { edges: DependencyEdge[]; externalDeps: string[] } {
  if (language === 'sql') {
    return {
      edges: resolveSqlForeignKeyEdges(importerPath, imports, ctx.sqlTableIndex),
      externalDeps: [],
    };
  }

  const edgeMap = new Map<string, { edge: DependencyEdge; symbols: Set<string> }>();
  const externalDeps = new Set<string>();

  for (const imp of imports) {
    let outcome: { internalPaths: string[]; externalPkg: string | null };
    if (language === 'go') {
      outcome = resolveGoImport(importerPath, imp, {
        filePathSet: ctx.filePathSet,
        goModules: ctx.goModules,
      });
    } else if (language === 'rust') {
      outcome = resolveRustImport(importerPath, imp, {
        filePathSet: ctx.filePathSet,
        cargoDeps: ctx.cargoDeps,
        crateRootDir: findNearestCrateRoot(importerPath, ctx.cargoCrateDirs),
      });
    } else if (language === 'java') {
      outcome = resolveJavaImport(importerPath, imp, {
        filePathSet: ctx.filePathSet,
      });
    } else if (language === 'c' || language === 'cpp') {
      outcome = resolveCppInclude(importerPath, imp, {
        filePathSet: ctx.filePathSet,
      });
    } else {
      continue;
    }

    if (outcome.internalPaths.length > 0) {
      for (const toPath of outcome.internalPaths) {
        if (toPath === importerPath) continue;
        const key = `${importerPath}\0${toPath}`;
        const existing = edgeMap.get(key);
        if (existing) {
          for (const sym of imp.importedSymbols) existing.symbols.add(sym);
        } else {
          edgeMap.set(key, {
            edge: {
              fromPath: importerPath,
              toPath,
              importedSymbols: [],
              isTypeOnly: false,
              isCircularMember: false,
            },
            symbols: new Set(imp.importedSymbols),
          });
        }
      }
    } else if (outcome.externalPkg) {
      externalDeps.add(outcome.externalPkg);
    }
  }

  const edges = [...edgeMap.values()]
    .map(({ edge, symbols }) => ({
      ...edge,
      importedSymbols: [...symbols].sort(),
    }))
    .sort((a, b) => a.fromPath.localeCompare(b.fromPath) || a.toPath.localeCompare(b.toPath));

  return {
    edges,
    externalDeps: [...externalDeps].sort(),
  };
}
