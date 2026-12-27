import type { DependencyEdge, RawRepoFile } from '@/types';
import { extractFallbackFile } from './fallbackExtractor';
import {
  buildExtendedResolverContext,
  resolveExtendedLanguageImports,
  type ExtendedResolverContext,
} from './grammars';
import { normalizePosixPath } from './language';
import type { ExtractedImport, TsConfigMetadata } from './types';

const TS_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];
const TS_BARREL_FILES = ['index.ts', 'index.tsx', 'index.js', 'index.jsx', 'index.mjs'];

const NODE_BUILTINS = new Set([
  'assert',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'dns',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'stream/promises',
  'string_decoder',
  'sys',
  'timers',
  'tls',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'worker_threads',
  'zlib',
]);

const PYTHON_STDLIB = new Set([
  '__future__',
  'abc',
  'argparse',
  'array',
  'asyncio',
  'base64',
  'binascii',
  'bisect',
  'codecs',
  'collections',
  'configparser',
  'contextlib',
  'copy',
  'csv',
  'dataclasses',
  'datetime',
  'decimal',
  'email',
  'enum',
  'errno',
  'fnmatch',
  'fractions',
  'functools',
  'gc',
  'glob',
  'gzip',
  'hashlib',
  'heapq',
  'hmac',
  'html',
  'http',
  'inspect',
  'io',
  'itertools',
  'json',
  'logging',
  'math',
  'multiprocessing',
  'operator',
  'os',
  'pathlib',
  'pickle',
  'platform',
  'pprint',
  'queue',
  'random',
  're',
  'secrets',
  'shutil',
  'signal',
  'socket',
  'sqlite3',
  'ssl',
  'stat',
  'statistics',
  'string',
  'struct',
  'subprocess',
  'sys',
  'tarfile',
  'tempfile',
  'textwrap',
  'threading',
  'time',
  'tomllib',
  'traceback',
  'types',
  'typing',
  'unittest',
  'urllib',
  'uuid',
  'warnings',
  'weakref',
  'xml',
  'zipfile',
  'zoneinfo',
]);

export interface ImportResolverContext {
  filePathSet: Set<string>;
  tsConfigs: Array<{ dir: string; config: TsConfigMetadata }>;
  jsDependencies: Set<string>;
  pythonDependencies: Set<string>;
  pythonSourceRoots: string[];
  manifestFrameworks: Set<string>;
  extendedContext: ExtendedResolverContext;
}

export interface ResolvedFileImports {
  edges: DependencyEdge[];
  externalDeps: string[];
}

function dirnamePosix(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function joinPosix(baseDir: string, rel: string): string {
  if (!baseDir) return normalizePosixPath(rel);
  if (!rel) return normalizePosixPath(baseDir);
  return normalizePosixPath(`${baseDir}/${rel}`);
}

export function buildImportResolverContext(files: readonly RawRepoFile[]): ImportResolverContext {
  const filePathSet = new Set<string>();
  const tsConfigs: Array<{ dir: string; config: TsConfigMetadata }> = [];
  const jsDependencies = new Set<string>();
  const pythonDependencies = new Set<string>();
  const pythonSourceRoots = new Set<string>();
  const manifestFrameworks = new Set<string>();

  for (const file of files) {
    const normalized = normalizePosixPath(file.path);
    filePathSet.add(normalized);
    const baseName = (normalized.split('/').pop() ?? normalized).toLowerCase();

    if (baseName === 'package.json') {
      const extracted = extractFallbackFile(normalized, file.content, 'json');
      for (const dep of extracted.declaredDependencies) {
        jsDependencies.add(dep);
      }
      for (const fw of extracted.frameworksDetected) {
        manifestFrameworks.add(fw);
      }
    } else if (/^(ts|js)config(\..+)?\.json$/.test(baseName)) {
      const extracted = extractFallbackFile(normalized, file.content, 'json');
      if (extracted.manifestInfo?.tsConfig) {
        tsConfigs.push({
          dir: dirnamePosix(normalized),
          config: extracted.manifestInfo.tsConfig,
        });
      }
    } else if (baseName === 'pyproject.toml') {
      const extracted = extractFallbackFile(normalized, file.content, 'toml');
      for (const dep of extracted.declaredDependencies) {
        pythonDependencies.add(dep);
      }
      for (const fw of extracted.frameworksDetected) {
        manifestFrameworks.add(fw);
      }
      for (const root of extracted.manifestInfo?.pythonSourceRoots ?? []) {
        if (root) pythonSourceRoots.add(normalizePosixPath(root));
      }
    }
  }

  // Prefer deepest directory configs first when matching ancestor tsconfig.
  tsConfigs.sort((a, b) => b.dir.length - a.dir.length);

  const extendedContext = buildExtendedResolverContext(files);
  for (const fw of extendedContext.manifestFrameworks) {
    manifestFrameworks.add(fw);
  }

  return {
    filePathSet,
    tsConfigs,
    jsDependencies,
    pythonDependencies,
    pythonSourceRoots: [...pythonSourceRoots],
    manifestFrameworks,
    extendedContext,
  };
}

function probeTsCandidate(baseCandidate: string, filePathSet: Set<string>): string | null {
  const normalized = normalizePosixPath(baseCandidate);
  if (!normalized) return null;

  for (const ext of TS_EXTENSIONS) {
    const candidate = `${normalized}${ext}`;
    if (filePathSet.has(candidate)) {
      return candidate;
    }
  }

  // Handle TypeScript NodeNext/ESM specifiers like "./foo.js" mapping to "./foo.ts" or "./foo.tsx".
  const jsExtMatch = /\.(?:mjs|cjs|js)$/.exec(normalized);
  if (jsExtMatch) {
    const stem = normalized.slice(0, -jsExtMatch[0].length);
    for (const tsExt of ['.ts', '.tsx', '.mts', '.cts']) {
      const candidate = `${stem}${tsExt}`;
      if (filePathSet.has(candidate)) {
        return candidate;
      }
    }
  }

  for (const barrel of TS_BARREL_FILES) {
    const candidate = `${normalized}/${barrel}`;
    if (filePathSet.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function extractNpmPackageName(specifier: string): string {
  if (specifier.startsWith('node:')) {
    return specifier;
  }
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0] ?? specifier;
}

function matchTsConfigPaths(
  specifier: string,
  importerPath: string,
  ctx: ImportResolverContext,
): string | null {
  for (const entry of ctx.tsConfigs) {
    if (entry.dir && !importerPath.startsWith(`${entry.dir}/`) && importerPath !== entry.dir) {
      continue;
    }
    const baseRoot = entry.config.baseUrl
      ? joinPosix(entry.dir, entry.config.baseUrl)
      : entry.dir;

    for (const [pattern, targets] of Object.entries(entry.config.paths)) {
      const starIndex = pattern.indexOf('*');
      if (starIndex === -1) {
        if (specifier === pattern) {
          for (const target of targets) {
            const resolved = probeTsCandidate(joinPosix(baseRoot, target), ctx.filePathSet);
            if (resolved) return resolved;
          }
        }
      } else {
        const prefix = pattern.slice(0, starIndex);
        const suffix = pattern.slice(starIndex + 1);
        if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
          const matched = specifier.slice(prefix.length, specifier.length - suffix.length);
          for (const target of targets) {
            const replaced = target.replace('*', matched);
            const resolved = probeTsCandidate(joinPosix(baseRoot, replaced), ctx.filePathSet);
            if (resolved) return resolved;
          }
        }
      }
    }

    if (entry.config.baseUrl) {
      const resolved = probeTsCandidate(joinPosix(baseRoot, specifier), ctx.filePathSet);
      if (resolved) return resolved;
    }
  }
  return null;
}

function resolveTsJsImport(
  importerPath: string,
  specifier: string,
  ctx: ImportResolverContext,
): { internalPath: string | null; externalPkg: string | null } {
  const cleanSpec = specifier.split('?')[0]?.split('#')[0] ?? specifier;
  if (!cleanSpec) return { internalPath: null, externalPkg: null };

  if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../') || cleanSpec.startsWith('/')) {
    const candidate = cleanSpec.startsWith('/')
      ? normalizePosixPath(cleanSpec)
      : joinPosix(dirnamePosix(importerPath), cleanSpec);
    return {
      internalPath: probeTsCandidate(candidate, ctx.filePathSet),
      externalPkg: null,
    };
  }

  if (cleanSpec.startsWith('node:') || NODE_BUILTINS.has(cleanSpec)) {
    return { internalPath: null, externalPkg: extractNpmPackageName(cleanSpec) };
  }

  const aliasMatch = matchTsConfigPaths(cleanSpec, importerPath, ctx);
  if (aliasMatch) {
    return { internalPath: aliasMatch, externalPkg: null };
  }

  const pkgName = extractNpmPackageName(cleanSpec);
  if (
    ctx.jsDependencies.has(pkgName) ||
    NODE_BUILTINS.has(pkgName) ||
    /^[a-zA-Z0-9@]/.test(cleanSpec)
  ) {
    return { internalPath: null, externalPkg: pkgName };
  }

  return { internalPath: null, externalPkg: null };
}

function probePythonCandidate(modulePath: string, filePathSet: Set<string>): string | null {
  const normalized = normalizePosixPath(modulePath);
  if (!normalized) return null;

  const fileCandidate = `${normalized}.py`;
  if (filePathSet.has(fileCandidate)) return fileCandidate;

  const initCandidate = `${normalized}/__init__.py`;
  if (filePathSet.has(initCandidate)) return initCandidate;

  return null;
}

function resolvePythonImport(
  importerPath: string,
  imp: ExtractedImport,
  ctx: ImportResolverContext,
): { internalPaths: string[]; externalPkg: string | null } {
  const relLevel = imp.relativeLevel ?? 0;
  if (relLevel > 0) {
    let baseDir = dirnamePosix(importerPath);
    for (let i = 1; i < relLevel; i += 1) {
      baseDir = dirnamePosix(baseDir);
    }
    const moduleRel = imp.specifier.replace(/\./g, '/');
    const targetBase = moduleRel ? joinPosix(baseDir, moduleRel) : baseDir;

    // Prefer submodule files (e.g. `from . import utils` -> `utils.py`) over package `__init__.py`.
    const subMatches: string[] = [];
    for (const sym of imp.importedSymbols) {
      if (sym && sym !== '*') {
        const subMod = probePythonCandidate(joinPosix(targetBase, sym), ctx.filePathSet);
        if (subMod) subMatches.push(subMod);
      }
    }
    if (subMatches.length > 0) {
      return { internalPaths: subMatches, externalPkg: null };
    }

    const direct = probePythonCandidate(targetBase, ctx.filePathSet);
    if (direct) return { internalPaths: [direct], externalPkg: null };
    return { internalPaths: [], externalPkg: null };
  }

  if (!imp.specifier) return { internalPaths: [], externalPkg: null };
  const modulePath = imp.specifier.replace(/\./g, '/');

  const roots = ['', ...ctx.pythonSourceRoots, 'src'];
  for (const root of roots) {
    const candidateBase = root ? joinPosix(root, modulePath) : modulePath;
    const subMatches: string[] = [];
    for (const sym of imp.importedSymbols) {
      if (sym && sym !== '*') {
        const subMod = probePythonCandidate(joinPosix(candidateBase, sym), ctx.filePathSet);
        if (subMod) subMatches.push(subMod);
      }
    }
    if (subMatches.length > 0) {
      return { internalPaths: subMatches, externalPkg: null };
    }

    const direct = probePythonCandidate(candidateBase, ctx.filePathSet);
    if (direct) return { internalPaths: [direct], externalPkg: null };
  }

  const topPkg = imp.specifier.split('.')[0] ?? imp.specifier;
  const normalizedPkg = topPkg.toLowerCase().replace(/-/g, '_');
  if (PYTHON_STDLIB.has(topPkg) || ctx.pythonDependencies.has(normalizedPkg) || /^[A-Za-z_]/.test(topPkg)) {
    return { internalPaths: [], externalPkg: topPkg };
  }

  return { internalPaths: [], externalPkg: null };
}

export function resolveFileImports(
  importerPath: string,
  language: string,
  imports: readonly ExtractedImport[],
  ctx: ImportResolverContext,
): ResolvedFileImports {
  if (
    language === 'go' ||
    language === 'rust' ||
    language === 'java' ||
    language === 'c' ||
    language === 'cpp' ||
    language === 'sql'
  ) {
    return resolveExtendedLanguageImports(importerPath, language, imports, ctx.extendedContext);
  }

  const edgeMap = new Map<string, { edge: DependencyEdge; symbols: Set<string> }>();
  const externalDeps = new Set<string>();

  for (const imp of imports) {
    let internalPaths: string[];
    let externalPkg: string | null;

    if (language === 'python') {
      const pyOutcome = resolvePythonImport(importerPath, imp, ctx);
      internalPaths = pyOutcome.internalPaths;
      externalPkg = pyOutcome.externalPkg;
    } else {
      const tsOutcome = resolveTsJsImport(importerPath, imp.specifier, ctx);
      internalPaths = tsOutcome.internalPath ? [tsOutcome.internalPath] : [];
      externalPkg = tsOutcome.externalPkg;
    }

    if (internalPaths.length > 0) {
      for (const internalPath of internalPaths) {
        const key = `${importerPath}\0${internalPath}`;
        const existing = edgeMap.get(key);
        if (existing) {
          existing.edge.isTypeOnly = existing.edge.isTypeOnly && imp.isTypeOnly;
          for (const sym of imp.importedSymbols) {
            existing.symbols.add(sym);
          }
        } else {
          edgeMap.set(key, {
            edge: {
              fromPath: importerPath,
              toPath: internalPath,
              importedSymbols: [],
              isTypeOnly: imp.isTypeOnly,
              isCircularMember: false,
            },
            symbols: new Set(imp.importedSymbols),
          });
        }
      }
    } else if (externalPkg) {
      externalDeps.add(externalPkg);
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
